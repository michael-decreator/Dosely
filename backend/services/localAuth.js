const db = require("../db");
const tenant = require("./tenantStore");

const {
    randomBytes,
    createHash
} = require("node:crypto");


const SESSION_DURATION = 8 * 60 * 60 * 1000;

const COOKIE_NAME = "dosely_session";

const COOKIE_OPTIONS = {
    httpOnly: true,
    sameSite: "strict",
    secure: Boolean(process.env.DOSELY_PUBLIC_ORIGIN),
    path: "/api"
};


// ==========================================
// SAVE VERIFIED CLOUD ACCOUNT LOCALLY
// ==========================================

function saveVerifiedAccount({
    user,
    profile,
    membership,
    workspace,
    settings,
    passwordHash
}) {

    if(tenant.enabled() && (tenant.current()?.id !== workspace.id || membership.workspace_id !== workspace.id)) throw new Error("Workspace identity mismatch.");
    if(!tenant.enabled() && process.env.DOSELY_PUBLIC_ORIGIN && (workspace.id !== process.env.DOSELY_WORKSPACE_ID || membership.workspace_id !== workspace.id)) throw new Error("Account is not provisioned for this shared host.");
    const now = Date.now();

    db.exec("BEGIN IMMEDIATE");

    try {

        // Workspace

        db.prepare(`
            INSERT INTO workspaces (
                id, name, email, phone, address
            )
            VALUES (?, ?, ?, ?, ?)

            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                email = excluded.email,
                phone = excluded.phone,
                address = excluded.address,
                updated_at = CURRENT_TIMESTAMP
        `).run(
            workspace.id,
            workspace.name,
            workspace.email || null,
            workspace.phone || null,
            workspace.address || null
        );


        // User account

        db.prepare(`
            INSERT INTO users (
                id, full_name, email,
                password_hash, phone
            )
            VALUES (?, ?, ?, ?, ?)

            ON CONFLICT(id) DO UPDATE SET
                full_name = excluded.full_name,
                email = excluded.email,
                password_hash = excluded.password_hash,
                phone = excluded.phone,
                updated_at = CURRENT_TIMESTAMP
        `).run(
            user.id,
            profile.full_name,
            user.email,
            passwordHash,
            profile.phone || null
        );


        // Employee membership

        db.prepare(`
            INSERT INTO memberships (
                id,
                workspace_id,
                user_id,
                employee_id,
                role,
                status,
                last_online_verified_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)

            ON CONFLICT(id) DO UPDATE SET
                employee_id = excluded.employee_id,
                role = excluded.role,
                status = excluded.status,
                last_online_verified_at =
                    excluded.last_online_verified_at,
                updated_at = CURRENT_TIMESTAMP
        `).run(
            membership.id,
            membership.workspace_id,
            user.id,
            membership.employee_id,
            membership.role,
            membership.status,
            now
        );


        // Workspace settings

        db.prepare(`
            INSERT INTO workspace_settings (
                workspace_id,
                currency,
                timezone,
                expiry_warning_days
            )
            VALUES (?, ?, ?, ?)

            ON CONFLICT(workspace_id) DO UPDATE SET
                currency = excluded.currency,
                timezone = excluded.timezone,
                expiry_warning_days =
                    excluded.expiry_warning_days,
                updated_at = CURRENT_TIMESTAMP
        `).run(
            workspace.id,
            settings.currency,
            settings.timezone,
            settings.expiry_warning_days
        );


        // Revoke previous sessions for this local account

        db.prepare(`
            DELETE FROM sessions
            WHERE membership_id = ?
        `).run(membership.id);


        db.exec("COMMIT");

    } catch (error) {

        db.exec("ROLLBACK");

        throw error;
    }
}


// ==========================================
// HASH SESSION TOKEN
// ==========================================

function hashSessionToken(token) {

    return createHash("sha256")
        .update(token)
        .digest("hex");
}


// ==========================================
// CREATE SESSION
// ==========================================

function createSession(membershipId) {

    const token = randomBytes(32).toString("hex");

    const tokenHash = hashSessionToken(token);

    const now = Date.now();

    const expiresAt = now + SESSION_DURATION;


    // Remove expired sessions

    db.prepare(`
        DELETE FROM sessions
        WHERE expires_at <= ?
    `).run(now);


    // Store the new session

    db.prepare(`
        INSERT INTO sessions (
            token_hash,
            membership_id,
            created_at,
            expires_at
        )
        VALUES (?, ?, ?, ?)
    `).run(
        tokenHash,
        membershipId,
        now,
        expiresAt
    );


    return tenant.enabled()?tenant.encode(tenant.current().id,token):token;
}


// ==========================================
// GET SESSION
// ==========================================

function getSession(token) {
    if(tenant.enabled()) token=tenant.token(token);

    if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        return null;
    }


    const tokenHash = hashSessionToken(token);


    const record = db.prepare(`
        SELECT
            s.membership_id,
            s.expires_at,

            u.id AS user_id,
            u.full_name,
            u.email,

            m.role,
            m.employee_id,

            w.id AS workspace_id,
            w.name AS workspace_name

        FROM sessions AS s

        JOIN memberships AS m
            ON m.id = s.membership_id

        JOIN users AS u
            ON u.id = m.user_id

        JOIN workspaces AS w
            ON w.id = m.workspace_id

        WHERE s.token_hash = ?
        AND s.expires_at > ?
        AND m.status = 'active'
        AND m.last_online_verified_at IS NOT NULL
    `).get(tokenHash, Date.now());


    if (!record) {
        return null;
    }


    return {
        membershipId: record.membership_id,

        expiresAt: record.expires_at,

        user: {
            id: record.user_id,
            fullName: record.full_name,
            email: record.email,
            role: record.role,
            employeeId: record.employee_id
        },

        workspace: {
            id: record.workspace_id,
            name: record.workspace_name
        }
    };
}


// ==========================================
// DESTROY SESSION
// ==========================================

function destroySession(token) {
    if(tenant.enabled()) token=tenant.token(token);

    if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        return;
    }

    db.prepare(`
        DELETE FROM sessions
        WHERE token_hash = ?
    `).run(hashSessionToken(token));
}


// ==========================================
// INVALIDATE LOCAL ACCESS
// ==========================================

function invalidateLocalAccess(userId) {
    if(tenant.enabled()&&!tenant.current()) return;

    db.prepare(`
        UPDATE memberships
        SET last_online_verified_at = NULL
        WHERE user_id = ?
    `).run(userId);


    db.prepare(`
        DELETE FROM sessions
        WHERE membership_id IN (
            SELECT id
            FROM memberships
            WHERE user_id = ?
        )
    `).run(userId);
}


// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================

function requireAuth(req, res, next) {

    const token = req.cookies?.[COOKIE_NAME];

    const session = getSession(token);


    if (!session) {

        res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);

        return res.status(401).json({
            status: "error",
            message: "Authentication required"
        });
    }


    req.auth = session;

    next();
}


// ==========================================
// ROLE AUTHORIZATION MIDDLEWARE
// ==========================================

function requireRole(...allowedRoles) {

    return (req, res, next) => {

        if (!req.auth) {

            return res.status(401).json({
                status: "error",
                message: "Authentication required"
            });
        }


        if (!allowedRoles.includes(req.auth.user.role)) {

            return res.status(403).json({
                status: "error",
                message: "Access denied"
            });
        }


        next();
    };
}


module.exports = {
    SESSION_DURATION,
    COOKIE_NAME,
    COOKIE_OPTIONS,
    saveVerifiedAccount,
    createSession,
    getSession,
    destroySession,
    invalidateLocalAccess,
    requireAuth,
    requireRole
};