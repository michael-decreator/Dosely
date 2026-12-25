-- A single authoritative database: revision changes commit atomically with business data.
CREATE TABLE workspace_revision (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
);
INSERT INTO workspace_revision(workspace_id,revision) SELECT id,0 FROM workspaces;
CREATE TABLE employee_permissions (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 membership_id TEXT NOT NULL REFERENCES memberships(id),
 denied_json TEXT NOT NULL CHECK(json_valid(denied_json)),
 version INTEGER NOT NULL CHECK(version>=1),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(workspace_id,membership_id)
);
CREATE TABLE security_events (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type IN ('permission_changed','access_denied')),
 subject TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX security_events_workspace ON security_events(workspace_id,created_at);
CREATE TRIGGER security_events_no_update BEFORE UPDATE ON security_events BEGIN SELECT RAISE(ABORT,'Security history is append only'); END;
CREATE TRIGGER security_events_no_delete BEFORE DELETE ON security_events BEGIN SELECT RAISE(ABORT,'Security history is append only'); END;
CREATE TABLE expense_request_refs (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
 expense_id TEXT NOT NULL REFERENCES business_expenses(id),
 PRIMARY KEY(workspace_id,request_id)
);
CREATE TRIGGER revision_catalogue_categories_insert AFTER INSERT ON catalogue_categories BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_categories_update AFTER UPDATE ON catalogue_categories BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_categories_delete AFTER DELETE ON catalogue_categories BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_products_insert AFTER INSERT ON catalogue_products BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_products_update AFTER UPDATE ON catalogue_products BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_products_delete AFTER DELETE ON catalogue_products BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_items_insert AFTER INSERT ON catalogue_items BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_items_update AFTER UPDATE ON catalogue_items BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_items_delete AFTER DELETE ON catalogue_items BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_preferences_insert AFTER INSERT ON catalogue_preferences BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_preferences_update AFTER UPDATE ON catalogue_preferences BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_preferences_delete AFTER DELETE ON catalogue_preferences BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_batches_insert AFTER INSERT ON catalogue_batches BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_batches_update AFTER UPDATE ON catalogue_batches BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_catalogue_batches_delete AFTER DELETE ON catalogue_batches BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_sales_insert AFTER INSERT ON business_sales BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_sales_update AFTER UPDATE ON business_sales BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_sales_delete AFTER DELETE ON business_sales BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_refunds_insert AFTER INSERT ON business_refunds BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_refunds_update AFTER UPDATE ON business_refunds BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_refunds_delete AFTER DELETE ON business_refunds BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_expenses_insert AFTER INSERT ON business_expenses BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_expenses_update AFTER UPDATE ON business_expenses BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_expenses_delete AFTER DELETE ON business_expenses BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_cash_counts_insert AFTER INSERT ON business_cash_counts BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_cash_counts_update AFTER UPDATE ON business_cash_counts BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_business_cash_counts_delete AFTER DELETE ON business_cash_counts BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_suppliers_insert AFTER INSERT ON procurement_suppliers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_suppliers_update AFTER UPDATE ON procurement_suppliers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_suppliers_delete AFTER DELETE ON procurement_suppliers BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_invoices_insert AFTER INSERT ON procurement_invoices BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_invoices_update AFTER UPDATE ON procurement_invoices BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_invoices_delete AFTER DELETE ON procurement_invoices BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_payments_insert AFTER INSERT ON procurement_payments BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_payments_update AFTER UPDATE ON procurement_payments BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_procurement_payments_delete AFTER DELETE ON procurement_payments BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_supplier_spending_insert AFTER INSERT ON supplier_spending BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_supplier_spending_update AFTER UPDATE ON supplier_spending BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_supplier_spending_delete AFTER DELETE ON supplier_spending BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_employee_permissions_insert AFTER INSERT ON employee_permissions BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_employee_permissions_update AFTER UPDATE ON employee_permissions BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_employee_permissions_delete AFTER DELETE ON employee_permissions BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_memberships_insert AFTER INSERT ON memberships BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_memberships_update AFTER UPDATE ON memberships BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_memberships_delete AFTER DELETE ON memberships BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_workspace_settings_insert AFTER INSERT ON workspace_settings BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_workspace_settings_update AFTER UPDATE ON workspace_settings BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER revision_workspace_settings_delete AFTER DELETE ON workspace_settings BEGIN
 INSERT INTO workspace_revision(workspace_id,revision) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET revision=revision+1;
END;
UPDATE app_metadata SET value='13' WHERE key='schema_version';
