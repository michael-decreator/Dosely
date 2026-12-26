const express = require("express");
const tenant = require("../services/tenantStore");

const { rateLimit } = require("express-rate-limit");

const createSupabaseClient =
    require("../config/supabase");

const {
    validatePassword,
    hashPassword
} = require("../utils/password");

const {
    SESSION_DURATION,
    COOKIE_NAME,
    COOKIE_OPTIONS,
    saveVerifiedAccount,
    createSession,
    destroySession,
    invalidateLocalAccess,
    requireAuth,
    requireRole
} = require("../services/localAuth");


const router = express.Router();


// Prevent caching authentication responses

router.use((req, res, next) => {

    res.set("Cache-Control", "no-store");

    next();
});


// Login and registration rate limiting

const authLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        status: "error",
        message: "Too many attempts. Please try again later."
    }
});


// ==========================================
// EMAIL VALIDATION
// ==========================================

function validEmail(email) {

    return (
        typeof email === "string" &&
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    );
}


// ==========================================
// GET ACTIVE MEMBERSHIP
// ==========================================

async function getActiveMembership(supabase, userId) {

    const { data, error } = await supabase
        .from("memberships")
        .select("id, workspace_id, user_id, employee_id, role, status")
        .eq("user_id", userId)
        .eq("status", "active")
        .maybeSingle();

    if (error) {
        throw error;
    }

    return data;
}


// ==========================================
// REGISTER NEW BUSINESS
// ==========================================

router.post("/register", authLimiter, async (req, res) => {

    const {
        workspaceName,
        fullName,
        email,
        password
    } = req.body || {};


    if (
        typeof workspaceName !== "string" ||
        workspaceName.trim().length < 2 ||
        workspaceName.trim().length > 120
    ) {
        return res.status(400).json({
            status: "error",
            message: "Enter a valid business name"
        });
    }


    if (
        typeof fullName !== "string" ||
        fullName.trim().length < 2 ||
        fullName.trim().length > 120
    ) {
        return res.status(400).json({
            status: "error",
            message: "Enter a valid full name"
        });
    }


    if (!validEmail(email)) {

        return res.status(400).json({
            status: "error",
            message: "Enter a valid email address"
        });
    }


    try {

        validatePassword(password);

    } catch (error) {

        return res.status(400).json({
            status: "error",
            message: error.message
        });
    }


    try {

        const supabase = createSupabaseClient();

        const { data, error } = await supabase.auth.signUp({
            email: email.trim().toLowerCase(),
            password,

            options: {
                data: {
                    full_name: fullName.trim(),
                    workspace_name: workspaceName.trim(),
                    dosely_owner_signup: true
                }
            }
        });


        if (error) {

            console.error(
                "Registration error:",
                error.code || error.name
            );

            return res.status(
                !error.status || error.status >= 500
                    ? 503
                    : 400
            ).json({
                status: "error",
                message: "Registration could not be completed",
                code: error.code
            });
        }


        if(tenant.enabled() && data?.session){
            await supabase.auth.signOut({scope:"local"});
            return res.status(503).json({status:"error",message:"Email confirmation must be enabled. Contact support."});
        }
        return res.status(202).json({
            status: "success",
            message: "Check your email for confirmation, then log in."
        });


    } catch {

        return res.status(503).json({
            status: "error",
            message: "Authentication service unavailable"
        });
    }
});


// ==========================================
// LOGIN
// ==========================================

router.post("/login", authLimiter, async (req, res) => {

    const { email, password } = req.body || {};


    if (!validEmail(email)) {

        return res.status(400).json({
            status: "error",
            message: "Enter a valid email address"
        });
    }


    try {

        validatePassword(password);

    } catch (error) {

        return res.status(400).json({
            status: "error",
            message: error.message
        });
    }


    let supabase;

    let signedIn = false;


    try {

        supabase = createSupabaseClient();


        // Verify the account with Supabase

        const { data, error } =
            await supabase.auth.signInWithPassword({
                email: email.trim().toLowerCase(),
                password
            });


        if (error) {

            console.error(
                "Supabase login error:",
                error.code || error.name
            );

            const unavailable =
                !error.status || error.status >= 500;


            return res.status(unavailable ? 503 : 401).json({
                status: "error",
                message: unavailable
                    ? "Online authentication unavailable"
                    : "Invalid credentials or unverified email"
            });
        }


        signedIn = true;

        const user = data.user;
        if(tenant.enabled() && !user?.email_confirmed_at) return res.status(401).json({status:"error",message:"Verify your email before signing in."});


        // Retrieve membership

        let membership = await getActiveMembership(
            supabase,
            user.id
        );


        // Complete registration for new owners

        if (
            !membership &&
            user.user_metadata?.dosely_owner_signup === true
        ) {

            const { error: registrationError } =
                await supabase.rpc(
                    "create_owner_workspace",
                    {
                        p_workspace_name:
                            user.user_metadata.workspace_name,

                        p_full_name:
                            user.user_metadata.full_name
                    }
                );


            if (registrationError) {

                invalidateLocalAccess(user.id);

                console.error(
                    "Workspace registration error:",
                    registrationError.code
                );

                return res.status(403).json({
                    status: "error",
                    message: "Business registration unavailable"
                });
            }


            membership = await getActiveMembership(
                supabase,
                user.id
            );
        }


        // Reject inactive accounts

        if (!membership) {

            invalidateLocalAccess(user.id);

            return res.status(403).json({
                status: "error",
                message: "No active business membership"
            });
        }


        // Retrieve authorized account information

        const [
            workspaceResult,
            profileResult,
            settingsResult
        ] = await Promise.all([

            supabase
                .from("workspaces")
                .select("id, name, email, phone, address")
                .eq("id", membership.workspace_id)
                .single(),

            supabase
                .from("profiles")
                .select("id, full_name, phone")
                .eq("id", user.id)
                .single(),

            supabase
                .from("workspace_settings")
                .select("workspace_id, currency, timezone, expiry_warning_days")
                .eq("workspace_id", membership.workspace_id)
                .single()

        ]);


        if (workspaceResult.error) {
            throw workspaceResult.error;
        }

        if (profileResult.error) {
            throw profileResult.error;
        }

        if (settingsResult.error) {
            throw settingsResult.error;
        }


        const workspace = workspaceResult.data;
        const profile = profileResult.data;
        const settings = settingsResult.data;


        if(tenant.enabled() && (membership.user_id!==user.id || membership.status!=="active" || !["owner","manager","staff"].includes(membership.role) || workspace.id!==membership.workspace_id || profile.id!==user.id || settings.workspace_id!==workspace.id)) throw new Error("Cloud workspace identity mismatch.");

        // Keep cosmetic email branding aligned with the verified workspace.
        // This metadata is never used to grant membership or authorize a request.
        if (user.user_metadata?.dosely_workspace_name !== workspace.name) {
            try {
                await supabase.auth.updateUser({data:{dosely_workspace_name:workspace.name}});
            } catch { /* Branding is optional; never block a valid login. */ }
        }

        // SaaS never stores password hashes; authentication always uses Supabase.
        const passwordHash = tenant.enabled() ? "ONLINE_LOGIN_REQUIRED" : await hashPassword(password);
        const issueSession = () => {
            saveVerifiedAccount({user,profile,membership,workspace,settings,passwordHash});
            return createSession(membership.id);
        };
        let token;
        if(tenant.enabled()){
            destroySession(req.cookies?.[COOKIE_NAME]);
            token=tenant.runVerified(workspace.id,issueSession);
        }else{
            destroySession(req.cookies?.[COOKIE_NAME]);
            token=issueSession();
        }

        // Store the token in an HTTP-only cookie

        res.cookie(COOKIE_NAME, token, {
            ...COOKIE_OPTIONS,
            maxAge: SESSION_DURATION
        });


        return res.status(200).json({

            status: "success",

            message: "Login successful",

            user: {
                id: user.id,
                fullName: profile.full_name,
                email: user.email,
                role: membership.role,
                employeeId: membership.employee_id
            },

            workspace: {
                id: workspace.id,
                name: workspace.name
            }
        });


    } catch (error) {

        console.error(
            "Login error:",
            error.code || error.name
        );

        return res.status(503).json({
            status: "error",
            message: "Unable to complete login"
        });


    } finally {

        // End the temporary Supabase authentication session.
        // The local Dosely session remains active.

        if (signedIn && supabase) {

            try {
                await supabase.auth.signOut({
                    scope: "local"
                });
            } catch {
                // Do not log authentication secrets
            }
        }
    }
});


// ==========================================
// GET CURRENT USER
// ==========================================

router.get("/me", requireAuth, (req, res) => {

    return res.json({
        status: "success",
        user: req.auth.user,
        workspace: req.auth.workspace,
        expiresAt: req.auth.expiresAt
    });
});


// ==========================================
// OWNER-ONLY TEST ENDPOINT
// ==========================================

router.get(
    "/owner-check",

    requireAuth,

    requireRole("owner"),

    (req, res) => {

        return res.json({
            status: "success",
            message: "Owner access granted"
        });
    }
);


// ==========================================
// LOGOUT
// ==========================================

router.post("/logout", (req, res) => {

    destroySession(req.cookies?.[COOKIE_NAME]);

    res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);

    return res.json({
        status: "success",
        message: "Logged out successfully"
    });
});


module.exports = router;