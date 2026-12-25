-- Purchase invoices and payments are immutable and scoped to the workspace.
CREATE TABLE procurement_suppliers (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 name TEXT NOT NULL COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
 address TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)), version INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
);
CREATE TABLE procurement_invoices (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 supplier_id TEXT NOT NULL, supplier_name TEXT NOT NULL, reference TEXT NOT NULL COLLATE NOCASE,
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL, invoice_date TEXT NOT NULL,
 due_date TEXT, notes TEXT NOT NULL, currency TEXT NOT NULL,
 total_minor INTEGER NOT NULL CHECK(total_minor>=0),
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id), actor_name TEXT NOT NULL,
 actor_employee_id TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,request_id), UNIQUE(workspace_id,supplier_id,reference),
 FOREIGN KEY(workspace_id,supplier_id) REFERENCES procurement_suppliers(workspace_id,id)
);
CREATE TABLE procurement_lines (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, invoice_id TEXT NOT NULL, item_id TEXT NOT NULL,
 batch_id TEXT NOT NULL, item_name TEXT NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
 expiry_kind TEXT NOT NULL CHECK(expiry_kind IN('dated','none')), expiry_date TEXT,
 unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor>=0),
 FOREIGN KEY(workspace_id,invoice_id) REFERENCES procurement_invoices(workspace_id,id),
 FOREIGN KEY(workspace_id,item_id) REFERENCES catalogue_items(workspace_id,id),
 FOREIGN KEY(workspace_id,batch_id) REFERENCES catalogue_batches(workspace_id,id),
 UNIQUE(batch_id)
);
CREATE TABLE procurement_payments (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, invoice_id TEXT NOT NULL,
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 payment_method TEXT NOT NULL CHECK(payment_method IN('Cash','Mobile money','Card','Bank transfer','Other')),
 payment_date TEXT NOT NULL, reference TEXT NOT NULL, notes TEXT NOT NULL,
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id), actor_name TEXT NOT NULL,
 actor_employee_id TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(workspace_id,invoice_id) REFERENCES procurement_invoices(workspace_id,id), UNIQUE(workspace_id,request_id)
);
CREATE TABLE procurement_supplier_events (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, supplier_id TEXT NOT NULL,
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id), actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL,
 action TEXT NOT NULL, reason TEXT NOT NULL, before_json TEXT, after_json TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(workspace_id,supplier_id) REFERENCES procurement_suppliers(workspace_id,id)
);
CREATE INDEX procurement_invoice_date ON procurement_invoices(workspace_id,invoice_date);
CREATE INDEX procurement_lines_invoice ON procurement_lines(workspace_id,invoice_id);
CREATE INDEX procurement_payment_invoice ON procurement_payments(workspace_id,invoice_id);
CREATE INDEX procurement_event_supplier ON procurement_supplier_events(workspace_id,supplier_id,created_at);
CREATE TRIGGER procurement_invoices_no_update BEFORE UPDATE ON procurement_invoices BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_invoices_no_delete BEFORE DELETE ON procurement_invoices BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_lines_no_update BEFORE UPDATE ON procurement_lines BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_lines_no_delete BEFORE DELETE ON procurement_lines BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_payments_no_update BEFORE UPDATE ON procurement_payments BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_payments_no_delete BEFORE DELETE ON procurement_payments BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_supplier_events_no_update BEFORE UPDATE ON procurement_supplier_events BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
CREATE TRIGGER procurement_supplier_events_no_delete BEFORE DELETE ON procurement_supplier_events BEGIN SELECT RAISE(ABORT,'Procurement records are append only'); END;
UPDATE app_metadata SET value='11' WHERE key='schema_version';
