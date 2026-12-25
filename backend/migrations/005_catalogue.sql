-- Local catalogue; no stock balances or cloud sync yet.
CREATE TABLE catalogue_categories (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 2 AND 80),
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
);
CREATE TABLE catalogue_products (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 category_id TEXT NOT NULL,
 name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 2 AND 120),
 version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name),
 FOREIGN KEY(workspace_id,category_id) REFERENCES catalogue_categories(workspace_id,id)
);
CREATE TABLE catalogue_items (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 product_id TEXT NOT NULL,
 variant TEXT NOT NULL DEFAULT '' COLLATE NOCASE CHECK(length(variant)<=80),
 sku TEXT NOT NULL COLLATE NOCASE CHECK(length(sku) BETWEEN 1 AND 64),
 cost_minor INTEGER NOT NULL CHECK(cost_minor BETWEEN 0 AND 100000000),
 markup_bps INTEGER NOT NULL CHECK(markup_bps BETWEEN 0 AND 100000),
 price_minor INTEGER GENERATED ALWAYS AS ((cost_minor*(10000+markup_bps)+5000)/10000) STORED,
 low_stock_threshold INTEGER NOT NULL CHECK(low_stock_threshold BETWEEN 0 AND 1000000),
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,sku), UNIQUE(workspace_id,product_id,variant),
 FOREIGN KEY(workspace_id,product_id) REFERENCES catalogue_products(workspace_id,id)
);
CREATE TABLE catalogue_audit (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 actor_user_id TEXT NOT NULL REFERENCES users(id),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL, actor_role TEXT NOT NULL,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('category','product','item')),
 entity_id TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(trim(reason))>=3),
 before_json TEXT, after_json TEXT, created_at TEXT NOT NULL
);
CREATE INDEX catalogue_items_product ON catalogue_items(workspace_id,product_id);
CREATE INDEX catalogue_audit_workspace ON catalogue_audit(workspace_id,created_at DESC);
CREATE TRIGGER catalogue_audit_no_update BEFORE UPDATE ON catalogue_audit BEGIN SELECT RAISE(ABORT,'Catalogue audit is append only'); END;
CREATE TRIGGER catalogue_audit_no_delete BEFORE DELETE ON catalogue_audit BEGIN SELECT RAISE(ABORT,'Catalogue audit is append only'); END;
UPDATE app_metadata SET value='5' WHERE key='schema_version';
