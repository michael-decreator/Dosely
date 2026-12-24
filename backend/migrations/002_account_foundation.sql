
-- Workspaces table

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);


-- Users table

CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    phone TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);


-- Memberships table

CREATE TABLE memberships (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,

    role TEXT NOT NULL
        CHECK (role IN ('owner', 'manager', 'staff')),

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN (
            'pending',
            'active',
            'suspended',
            'deactivated'
        )),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id),

    FOREIGN KEY (user_id)
        REFERENCES users(id),

    UNIQUE (workspace_id, user_id),
    UNIQUE (workspace_id, employee_id)
);


-- Prevent multiple active memberships for a user

CREATE UNIQUE INDEX one_active_workspace_per_user
ON memberships(user_id)
WHERE status = 'active';


-- Workspace settings table

CREATE TABLE workspace_settings (
    workspace_id TEXT PRIMARY KEY NOT NULL,

    currency TEXT NOT NULL DEFAULT 'GHS',

    timezone TEXT NOT NULL DEFAULT 'Africa/Accra',

    expiry_warning_days INTEGER NOT NULL DEFAULT 30
        CHECK (expiry_warning_days > 0),

    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id)
);


-- Update database schema version

UPDATE app_metadata
SET value = '2'
WHERE key = 'schema_version';
