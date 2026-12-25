-- Record the last successful online account verification

ALTER TABLE memberships
ADD COLUMN last_online_verified_at INTEGER;


-- Store local authentication sessions

CREATE TABLE sessions (

    token_hash TEXT PRIMARY KEY NOT NULL,

    membership_id TEXT NOT NULL,

    created_at INTEGER NOT NULL,

    expires_at INTEGER NOT NULL,

    FOREIGN KEY (membership_id)
        REFERENCES memberships(id)

);


CREATE INDEX sessions_membership_index
ON sessions(membership_id);


CREATE INDEX sessions_expiry_index
ON sessions(expires_at);


UPDATE app_metadata
SET value = '3'
WHERE key = 'schema_version';