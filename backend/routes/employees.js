const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { randomBytes, createHash } = require("node:crypto");
const db = require("../db");
const mail = require("../services/emailTransport");
const createSupabaseClient = require("../config/supabase");
const { validatePassword } = require("../utils/password");
const { requireAuth, requireRole } = require("../services/localAuth");
const { readDirectory, cacheDirectory } = require("../services/employeeDirectory");

const employeesRouter = express.Router();
const enrollmentRouter = express.Router();
for (const router of [employeesRouter, enrollmentRouter]) {
    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });
}

const limiter = () => rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 25,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { status: "error", message: "Too many attempts. Wait a few minutes and try again." }
});
const ownerLimiter = limiter();
const enrollmentLimiter = limiter();

class RequestError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function validPassword(value) {
    try { validatePassword(value); }
    catch (error) { throw new RequestError(400, error.message); }
    return value;
}

function validEmail(value) {
    if (typeof value !== "string" || value.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
        throw new RequestError(400, "Enter a valid email address.");
    }
    return value.trim().toLowerCase();
}

function validText(value, min, max, message) {
    if (typeof value !== "string" || [...value.trim()].length < min || [...value.trim()].length > max) {
        throw new RequestError(400, message);
    }
    return value.trim();
}

function validRole(value) {
    if (!["manager", "staff"].includes(value)) throw new RequestError(400, "Select Manager or Staff.");
    return value;
}

function validId(value) {
    if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) {
        throw new RequestError(400, "Invalid employee or invitation.");
    }
    return value;
}

function hashCode(value) {
    if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value.trim())) {
        throw new RequestError(400, "Enter the complete invitation code.");
    }
    return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

const approvedErrors = new Set([
    "This email already has a membership in this workspace",
    "An active invitation already exists for this email",
    "Employee ID limit reached",
    "This membership cannot be changed from its current status",
    "No employee changes were made",
    "Invitation is invalid, expired or already used",
    "Account already has a business membership",
    "Workspace is unavailable",
]);

function cloudRpcError(error) {
    if (error.code === "42501") return new RequestError(403, "You are not authorized to perform this operation.");
    if (error.code === "22023" || error.code === "22P02") return new RequestError(400, "Invalid employee details.");
    if (error.code === "P0001" && approvedErrors.has(error.message)) return new RequestError(409, error.message + ".");
    if (error.code === "PGRST202") return new RequestError(503, "Employee cloud migration is not installed. Run migration 004 in Supabase.");
    return new RequestError(503, "Cloud request failed or could not be confirmed. Check your connection and refresh before retrying a change.");
}

function authError(error) {
    if (error.status === 429) return new RequestError(429, "Too many requests. Wait and try again.");
    if (!error.status || error.status >= 500) return new RequestError(503, "Cloud authentication unavailable.");
    return new RequestError(401, "Invalid password or unverified email.");
}

async function signOutQuietly(supabase) {
    try { await supabase.auth.signOut({scope: "local"}); } catch { /* no secrets logged */ }
}

async function withCloudAccount(email, password, work) {
    const supabase = createSupabaseClient();
    let authenticated = false;
    try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw authError(error);
        authenticated = true;
        if (!data?.user?.email_confirmed_at) throw new RequestError(403, "Verify your email to continue.");
        return await work(supabase, data.user);
    } finally {
        if (authenticated) await signOutQuietly(supabase);
    }
}

function sendError(res, error) {
    if (error instanceof RequestError) {
        return res.status(error.status).json({ status: "error", message: error.message });
    }
    console.error("Employee operation failed"); // never log passwords, codes or response payloads
    return res.status(503).json({ status: "error", message: "Employee service unavailable. Refresh before retrying a change." });
}

// Only the locally authenticated owner can read cached workspace data.
employeesRouter.use(requireAuth, requireRole("owner"));
employeesRouter.get("/", (req, res) => {
    try {
        return res.json({ status: "success", ...readDirectory(db, req.auth.workspace.id) });
    } catch (error) { return sendError(res, error); }
});

// Each online employee operation requires the current owner's password again.
// No privileged key, cloud session token, or password is retained in the browser.
for (const [route, action] of [["refresh","list"],["invite","invite"],["update","update"],["cancel","cancel"]]) {
    employeesRouter.post("/" + route, ownerLimiter, async (req, res) => {
        try {
            const input = req.body || {};
            const password = validPassword(input.password);
            const payload = {};
            let code;

            if (action !== "list") payload.reason = validText(input.reason, 3, 500, "Enter a reason between 3 and 500 characters.");
            if (action === "invite" || action === "update") {
                payload.fullName = validText(input.fullName, 2, 120, "Enter a valid employee name.");
                payload.role = validRole(input.role);
            }
            if (action === "invite") {
                payload.email = validEmail(input.email);
                code = randomBytes(32).toString("hex");
                payload.tokenHash = hashCode(code);
            }
            if (action === "update" || action === "cancel") payload.targetId = validId(input.targetId);
            if (action === "update") {
                if (!["active","suspended"].includes(input.status)) throw new RequestError(400, "Choose Active or Suspended.");
                payload.status = input.status;
            }

            const result = await withCloudAccount(req.auth.user.email, password, async (supabase, user) => {
                if (user.id !== req.auth.user.id) throw new RequestError(403, "Your verified account does not match this session. Sign in again.");
                const { data, error } = await supabase.rpc("manage_employees", {
                    p_workspace: req.auth.workspace.id,
                    p_action: action,
                    p_payload: payload
                });
                if (error) throw cloudRpcError(error);
                if (!data?.snapshot || data.snapshot.workspaceId !== req.auth.workspace.id) {
                    throw new RequestError(503, "Cloud response could not be verified. Refresh before retrying a change.");
                }
                return data;
            });

            // Cloud action is committed. A cache failure must not hide a successful invitation
            // or encourage the owner to retry a mutation that has already happened.
            let directory;
            let warning;
            try { directory = cacheDirectory(db, req.auth.workspace.id, result.snapshot); }
            catch {
                directory = { snapshot: result.snapshot, refreshedAt: null };
                warning = "Cloud change succeeded, but the local directory could not be updated. Refresh before relying on offline information.";
                console.error("Employee directory cache update failed");
            }

            // The code is already committed and is always returned for private manual sharing.
            // Do not store the raw invitation code in an email history table or retry blindly.
            let mailMessage="";
            if(code && mail.config().ready){
                try{
                    const brand=db.prepare("SELECT name FROM workspaces WHERE id=?").get(req.auth.workspace.id)?.name || "Your business";
                    const invitation=mail.payload(brand,payload.email,"Employee invitation",[
                        ["Join your team",["You have been invited to "+brand+". Open Dosely and select Join as employee. Use the exact invited email address, set your own password, and verify your email."]],
                        ["Private invitation code",[code,"This code expires in seven days. Do not share it. If you did not expect an invitation, ignore this email."]],
                        ["Open Dosely",[process.env.DOSELY_PUBLIC_ORIGIN||"Open Dosely on the authorized business computer."]]
                    ]);
                    await mail.send(invitation,mail.hash("employee-invite:"+result.invitationId),mail.config(),(url,opts)=>fetch(url,{...opts,signal:AbortSignal.timeout(5000)}));
                    mailMessage=" Email accepted by the provider.";
                }catch{warning=[warning,"Invitation was created, but email acceptance could not be confirmed. Share the code privately; do not create a duplicate invitation."].filter(Boolean).join(" ");}
            }
            const messages = { list:"Employee directory refreshed.",invite:"Invitation created."+mailMessage,update:"Employee updated.",cancel:"Invitation cancelled." };
            return res.status(action === "invite" ? 201 : 200).json({
                status: "success", message: messages[action], ...directory,
                ...(warning ? { warning } : {}),
                ...(code ? { invitationCode: code, invitationId: result.invitationId } : {})
            });
        } catch (error) { return sendError(res, error); }
    });
}

// Invited employees create their own Supabase account. Registration does NOT grant a role.
enrollmentRouter.post("/register", enrollmentLimiter, async (req, res) => {
    try {
        const input = req.body || {};
        const email = validEmail(input.email);
        const password = validPassword(input.password);
        const tokenHash = hashCode(input.code);
        const supabase = createSupabaseClient();
        const check = await supabase.rpc("employee_invite_valid", { p_email: email, p_token_hash: tokenHash });
        if (check.error) throw cloudRpcError(check.error);
        if (check.data !== true) throw new RequestError(400, "Invalid or expired invitation for this email.");

        // Cosmetic branding only. Older cloud installations may not have the optional lookup yet.
        let brand;
        try{
            const result=await supabase.rpc("employee_invite_brand",{p_email:email,p_token_hash:tokenHash});
            if(!result.error&&typeof result.data==="string")brand=result.data;
        }catch{}
        const { data, error } = await supabase.auth.signUp({
            email, password, options: { data: { dosely_owner_signup: false, ...(brand?{dosely_workspace_name:brand}:{}) } }
        });
        if (error) {
            if (error.code === "email_address_not_authorized") {
                throw new RequestError(400, "Email delivery is not authorized for this address. Configure Supabase custom SMTP for employee emails.");
            }
            if (error.status === 429) throw new RequestError(429, "Email rate limit reached. Wait before trying again.");
            throw new RequestError(400, "Registration could not be completed. If you already have a confirmed account, use Activate invitation.");
        }
        if (data?.session) {
            await signOutQuietly(supabase);
            throw new RequestError(403, "Email confirmation must remain enabled in Supabase.");
        }
        return res.status(202).json({ status: "success", message: "Check your email and verify it. Then activate your invitation." });
    } catch (error) { return sendError(res, error); }
});

// After email verification, the authenticated employee accepts the code.
// The cloud database is responsible for matching email, role and workspace.
enrollmentRouter.post("/activate", enrollmentLimiter, async (req, res) => {
    try {
        const input = req.body || {};
        const email = validEmail(input.email);
        const password = validPassword(input.password);
        const tokenHash = hashCode(input.code);
        const result = await withCloudAccount(email, password, async (supabase) => {
            const { data, error } = await supabase.rpc("accept_employee_invite", { p_token_hash: tokenHash });
            if (error) throw cloudRpcError(error);
            return data;
        });
        return res.json({ status: "success", message: "Invitation accepted. Sign in to Dosely.", employeeId: result?.employeeId });
    } catch (error) { return sendError(res, error); }
});

module.exports = { employeesRouter, enrollmentRouter };
