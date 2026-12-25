CREATE TABLE business_customers (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 code TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,code)
);
CREATE INDEX customers_name ON business_customers(workspace_id,name COLLATE NOCASE);
CREATE TABLE customer_sale_links (
 workspace_id TEXT NOT NULL, sale_id TEXT NOT NULL, customer_id TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(workspace_id,sale_id),
 FOREIGN KEY(workspace_id,sale_id) REFERENCES business_sales(workspace_id,id),
 FOREIGN KEY(workspace_id,customer_id) REFERENCES business_customers(workspace_id,id)
);
CREATE INDEX customer_sales_history ON customer_sale_links(workspace_id,customer_id,created_at);
CREATE TRIGGER customer_sale_links_no_update BEFORE UPDATE ON customer_sale_links BEGIN SELECT RAISE(ABORT,'Customer sale links are append only'); END;
CREATE TRIGGER customer_sale_links_no_delete BEFORE DELETE ON customer_sale_links BEGIN SELECT RAISE(ABORT,'Customer sale links are append only'); END;
CREATE TABLE catalogue_barcodes (
 workspace_id TEXT NOT NULL, item_id TEXT NOT NULL, barcode TEXT COLLATE NOCASE,
 version INTEGER NOT NULL CHECK(version>=1), updated_at TEXT NOT NULL,
 PRIMARY KEY(workspace_id,item_id), UNIQUE(workspace_id,barcode),
 FOREIGN KEY(workspace_id,item_id) REFERENCES catalogue_items(workspace_id,id)
);
-- Audit deliberately omits phone numbers, customer names and purchase details.
CREATE TABLE operations_events (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id), actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('customer','barcode')), entity_id TEXT NOT NULL,
 action TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX operations_events_scope ON operations_events(workspace_id,entity_type,entity_id,created_at);
CREATE TRIGGER operations_events_no_update BEFORE UPDATE ON operations_events BEGIN SELECT RAISE(ABORT,'Operations history is append only'); END;
CREATE TRIGGER operations_events_no_delete BEFORE DELETE ON operations_events BEGIN SELECT RAISE(ABORT,'Operations history is append only'); END;
-- Previously restricted employee accounts never gain a new capability silently.
UPDATE employee_permissions SET denied_json=json_insert(json_insert(denied_json,'$[#]','customers'),'$[#]','customerLink'),
 version=version+1,updated_at=CURRENT_TIMESTAMP;
CREATE TRIGGER revision_business_customers_insert AFTER INSERT ON business_customers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_customers_update AFTER UPDATE ON business_customers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_customers_delete AFTER DELETE ON business_customers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_customer_sale_links_insert AFTER INSERT ON customer_sale_links BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_barcodes_insert AFTER INSERT ON catalogue_barcodes BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_barcodes_update AFTER UPDATE ON catalogue_barcodes BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_barcodes_delete AFTER DELETE ON catalogue_barcodes BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_operations_events_insert AFTER INSERT ON operations_events BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
UPDATE app_metadata SET value='14' WHERE key='schema_version';
