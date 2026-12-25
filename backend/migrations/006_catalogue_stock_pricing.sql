-- Preserve existing prices exactly. Owners/managers may switch to automatic rounding later.
ALTER TABLE catalogue_items ADD COLUMN pricing_mode TEXT NOT NULL DEFAULT 'manual' CHECK(pricing_mode IN ('auto','manual'));
ALTER TABLE catalogue_items ADD COLUMN manual_price_minor INTEGER CHECK(manual_price_minor BETWEEN 0 AND 1100000000);
UPDATE catalogue_items SET manual_price_minor=price_minor;
ALTER TABLE catalogue_items DROP COLUMN price_minor;
ALTER TABLE catalogue_items ADD COLUMN price_minor INTEGER GENERATED ALWAYS AS (
 CASE WHEN pricing_mode='manual' THEN manual_price_minor
 ELSE ((cost_minor*(10000+markup_bps)+999999)/1000000)*100 END
) VIRTUAL;
CREATE TRIGGER catalogue_price_insert BEFORE INSERT ON catalogue_items
 WHEN (NEW.pricing_mode='manual' AND NEW.manual_price_minor IS NULL) OR (NEW.pricing_mode='auto' AND NEW.manual_price_minor IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'Invalid pricing mode'); END;
CREATE TRIGGER catalogue_price_update BEFORE UPDATE ON catalogue_items
 WHEN (NEW.pricing_mode='manual' AND NEW.manual_price_minor IS NULL) OR (NEW.pricing_mode='auto' AND NEW.manual_price_minor IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'Invalid pricing mode'); END;
ALTER TABLE catalogue_categories ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1));
ALTER TABLE catalogue_products ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1));
ALTER TABLE catalogue_items ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1));

CREATE TABLE catalogue_preferences (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
 default_markup_bps INTEGER NOT NULL CHECK(default_markup_bps BETWEEN 0 AND 100000),
 version INTEGER NOT NULL DEFAULT 1
);
-- Expand audit entity type without losing existing audit rows or their history.
DROP TRIGGER catalogue_audit_no_update;
DROP TRIGGER catalogue_audit_no_delete;
DROP INDEX catalogue_audit_workspace;
ALTER TABLE catalogue_audit RENAME TO catalogue_audit_previous;
CREATE TABLE catalogue_audit (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 actor_user_id TEXT NOT NULL REFERENCES users(id),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL, actor_role TEXT NOT NULL,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('category','product','item','settings','stock')),
 entity_id TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(trim(reason))>=3),
 before_json TEXT, after_json TEXT, created_at TEXT NOT NULL
);
INSERT INTO catalogue_audit SELECT * FROM catalogue_audit_previous ORDER BY rowid;
DROP TABLE catalogue_audit_previous;
CREATE INDEX catalogue_audit_workspace ON catalogue_audit(workspace_id,created_at DESC);
CREATE TRIGGER catalogue_audit_no_update BEFORE UPDATE ON catalogue_audit BEGIN SELECT RAISE(ABORT,'Catalogue audit is append only'); END;
CREATE TRIGGER catalogue_audit_no_delete BEFORE DELETE ON catalogue_audit BEGIN SELECT RAISE(ABORT,'Catalogue audit is append only'); END;

-- An empty ledger means the opening count is unknown, not that there are zero units.
CREATE TABLE catalogue_stock_movements (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 item_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('opening','receipt','adjustment')),
 delta INTEGER NOT NULL CHECK(delta BETWEEN -100000000 AND 100000000),
 unit_cost_minor INTEGER CHECK(unit_cost_minor BETWEEN 0 AND 100000000),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=3),
 created_at TEXT NOT NULL,
 FOREIGN KEY(workspace_id,item_id) REFERENCES catalogue_items(workspace_id,id),
 CHECK((kind='opening' AND delta>=0 AND unit_cost_minor IS NOT NULL) OR
       (kind='receipt' AND delta>0 AND unit_cost_minor IS NOT NULL) OR
       (kind='adjustment' AND delta<>0 AND unit_cost_minor IS NULL))
);
CREATE UNIQUE INDEX catalogue_one_opening ON catalogue_stock_movements(workspace_id,item_id) WHERE kind='opening';
CREATE INDEX catalogue_movements_item ON catalogue_stock_movements(workspace_id,item_id);
CREATE TRIGGER catalogue_stock_no_update BEFORE UPDATE ON catalogue_stock_movements BEGIN SELECT RAISE(ABORT,'Stock movements are append only'); END;
CREATE TRIGGER catalogue_stock_no_delete BEFORE DELETE ON catalogue_stock_movements BEGIN SELECT RAISE(ABORT,'Stock movements are append only'); END;
UPDATE app_metadata SET value='6' WHERE key='schema_version';
