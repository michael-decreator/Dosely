-- Append-only full refunds. The physical items are NOT returned to sellable stock.
CREATE TABLE business_refunds (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL,
 sale_id TEXT NOT NULL,
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL,
 actor_employee_id TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason))>=3),
 created_at TEXT NOT NULL,
 UNIQUE(workspace_id,sale_id),
 FOREIGN KEY(workspace_id,sale_id) REFERENCES business_sales(workspace_id,id)
);
CREATE INDEX business_refunds_period ON business_refunds(workspace_id,created_at);
CREATE TRIGGER business_refunds_no_update BEFORE UPDATE ON business_refunds BEGIN SELECT RAISE(ABORT,'Refunds are append only'); END;
CREATE TRIGGER business_refunds_no_delete BEFORE DELETE ON business_refunds BEGIN SELECT RAISE(ABORT,'Refunds are append only'); END;
-- Each reconciliation is an immutable snapshot. Later sales can require another count.
CREATE TABLE business_cash_counts (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 business_day TEXT NOT NULL,
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL,
 actor_employee_id TEXT NOT NULL,
 opening_minor INTEGER NOT NULL CHECK(opening_minor>=0),
 cash_sales_minor INTEGER NOT NULL CHECK(cash_sales_minor>=0),
 cash_refunds_minor INTEGER NOT NULL CHECK(cash_refunds_minor>=0),
 other_in_minor INTEGER NOT NULL CHECK(other_in_minor>=0),
 other_out_minor INTEGER NOT NULL CHECK(other_out_minor>=0),
 counted_minor INTEGER NOT NULL CHECK(counted_minor>=0),
 notes TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX business_cash_counts_day ON business_cash_counts(workspace_id,business_day,created_at);
CREATE TRIGGER business_cash_counts_no_update BEFORE UPDATE ON business_cash_counts BEGIN SELECT RAISE(ABORT,'Cash counts are append only'); END;
CREATE TRIGGER business_cash_counts_no_delete BEFORE DELETE ON business_cash_counts BEGIN SELECT RAISE(ABORT,'Cash counts are append only'); END;
UPDATE app_metadata SET value='10' WHERE key='schema_version';
