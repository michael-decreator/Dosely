-- Latest verified employee directory per workspace. This is a read-only cache.
-- It never contains passwords, invitation token hashes, or Supabase sessions.
CREATE TABLE employee_directory_cache (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id),
    cloud_version INTEGER NOT NULL,
    refreshed_at INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL
);

UPDATE app_metadata SET value='4' WHERE key='schema_version';
