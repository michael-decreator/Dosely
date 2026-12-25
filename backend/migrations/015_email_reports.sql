-- One opt-in subscription per verified owner, never an arbitrary mailbox.
CREATE TABLE email_report_settings (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 membership_id TEXT NOT NULL REFERENCES memberships(id),
 email TEXT NOT NULL,
 active INTEGER NOT NULL CHECK(active IN (0,1)),
 daily_enabled INTEGER NOT NULL CHECK(daily_enabled IN (0,1)),
 weekly_enabled INTEGER NOT NULL CHECK(weekly_enabled IN (0,1)),
 daily_time TEXT NOT NULL, weekly_time TEXT NOT NULL,
 weekly_day INTEGER NOT NULL CHECK(weekly_day BETWEEN 0 AND 6),
 daily_next TEXT, weekly_next TEXT,
 version INTEGER NOT NULL CHECK(version>=1),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(workspace_id,membership_id)
);
CREATE TABLE email_report_jobs (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 membership_id TEXT NOT NULL REFERENCES memberships(id),
 email TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('daily','weekly','test','manual_daily','manual_weekly')),
 period_start TEXT NOT NULL, period_end TEXT NOT NULL,
 scheduled_for TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','sending','accepted','failed','review','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 first_attempt_at TEXT, next_attempt_at TEXT NOT NULL,
 provider_id TEXT, error TEXT, payload_json TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX email_reports_due ON email_report_jobs(status,next_attempt_at);
CREATE INDEX email_reports_history ON email_report_jobs(workspace_id,membership_id,created_at DESC);
UPDATE app_metadata SET value='15' WHERE key='schema_version';
