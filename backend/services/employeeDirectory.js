/* Read-only directory snapshot. User credentials stay in the existing users table;
   account rows are created only by the existing successful online login path. */
function readDirectory(db, workspaceId) {
    const row = db.prepare(
        "SELECT snapshot_json, refreshed_at FROM employee_directory_cache WHERE workspace_id=?"
    ).get(workspaceId);
    return row ? { snapshot: JSON.parse(row.snapshot_json), refreshedAt: row.refreshed_at } :
        { snapshot: null, refreshedAt: null };
}

function cacheDirectory(db, workspaceId, snapshot) {
    if (snapshot?.workspaceId !== workspaceId ||
        !Number.isSafeInteger(snapshot.version) ||
        !Array.isArray(snapshot.employees) ||
        !Array.isArray(snapshot.invitations) ||
        !Array.isArray(snapshot.activity)) {
        throw new Error("Invalid directory snapshot");
    }

    db.exec("BEGIN IMMEDIATE");
    try {
        const previous = db.prepare("SELECT cloud_version FROM employee_directory_cache WHERE workspace_id=?").get(workspaceId);
        if (previous && previous.cloud_version >= snapshot.version) {
            db.exec("COMMIT");
            return readDirectory(db, workspaceId);
        }

        const byId = new Map(snapshot.employees.map(employee => [employee.id, employee]));
        const local = db.prepare("SELECT id, user_id, role, status FROM memberships WHERE workspace_id=?").all(workspaceId);

        for (const membership of local) {
            const item = byId.get(membership.id);
            if (item && (item.userId !== membership.user_id ||
                !["owner","manager","staff"].includes(item.role) ||
                !["pending","active","suspended","deactivated"].includes(item.status))) {
                throw new Error("Invalid directory membership");
            }
            const newRole = item?.role || membership.role;
            const newStatus = item?.status || "deactivated";
            const permissionsChanged = newRole !== membership.role || newStatus !== membership.status;
            if (permissionsChanged) {
                db.prepare(`UPDATE memberships SET role=?, status=?, last_online_verified_at=NULL,
                    updated_at=CURRENT_TIMESTAMP WHERE id=? AND workspace_id=?`)
                    .run(newRole, newStatus, membership.id, workspaceId);
                db.prepare("DELETE FROM sessions WHERE membership_id=?").run(membership.id);
            }
            if (item && typeof item.fullName === "string") {
                db.prepare("UPDATE users SET full_name=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
                    .run(item.fullName, membership.user_id);
            }
        }

        const refreshedAt = Date.now();
        db.prepare(`INSERT INTO employee_directory_cache(workspace_id,cloud_version,refreshed_at,snapshot_json)
            VALUES(?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET cloud_version=excluded.cloud_version,
               refreshed_at=excluded.refreshed_at,snapshot_json=excluded.snapshot_json`)
            .run(workspaceId, snapshot.version, refreshedAt, JSON.stringify(snapshot));
        db.exec("COMMIT");
        return { snapshot, refreshedAt };
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

module.exports = { readDirectory, cacheDirectory };
