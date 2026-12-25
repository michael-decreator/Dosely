-- Supplier spending is a cash-outflow record, not a second cost of goods sold.
ALTER TABLE catalogue_batches ADD COLUMN supplier_id TEXT REFERENCES procurement_suppliers(id);
ALTER TABLE catalogue_batches ADD COLUMN supplier_name TEXT;
UPDATE catalogue_batches AS b SET
 supplier_id=(SELECT i.supplier_id FROM procurement_lines l JOIN procurement_invoices i ON i.workspace_id=l.workspace_id AND i.id=l.invoice_id WHERE l.workspace_id=b.workspace_id AND l.batch_id=b.id),
 supplier_name=(SELECT i.supplier_name FROM procurement_lines l JOIN procurement_invoices i ON i.workspace_id=l.workspace_id AND i.id=l.invoice_id WHERE l.workspace_id=b.workspace_id AND l.batch_id=b.id)
 WHERE EXISTS(SELECT 1 FROM procurement_lines l WHERE l.workspace_id=b.workspace_id AND l.batch_id=b.id);
CREATE TABLE supplier_spending (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 supplier_id TEXT NOT NULL, supplier_name TEXT NOT NULL,
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 expense_date TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(workspace_id,request_id),
 FOREIGN KEY(workspace_id,supplier_id) REFERENCES procurement_suppliers(workspace_id,id)
);
CREATE INDEX supplier_spending_period ON supplier_spending(workspace_id,expense_date);
CREATE INDEX supplier_spending_supplier ON supplier_spending(workspace_id,supplier_id);
CREATE TRIGGER supplier_spending_no_update BEFORE UPDATE ON supplier_spending BEGIN SELECT RAISE(ABORT,'Supplier spending is append only'); END;
CREATE TRIGGER supplier_spending_no_delete BEFORE DELETE ON supplier_spending BEGIN SELECT RAISE(ABORT,'Supplier spending is append only'); END;
CREATE VIEW all_supplier_spending AS
 SELECT id,workspace_id,supplier_id,supplier_name,amount_minor,expense_date,notes,actor_membership_id,actor_name,actor_employee_id,created_at,'direct' AS source FROM supplier_spending
 UNION ALL
 SELECT p.id,p.workspace_id,i.supplier_id,i.supplier_name,p.amount_minor,p.payment_date,'Invoice '||i.reference,p.actor_membership_id,p.actor_name,p.actor_employee_id,p.created_at,'invoice' FROM procurement_payments p JOIN procurement_invoices i ON i.workspace_id=p.workspace_id AND i.id=p.invoice_id;
CREATE VIEW all_business_expenses AS
 SELECT id,workspace_id,actor_membership_id,actor_name,actor_employee_id,category,description,amount_minor,expense_date,created_at,'operating' AS source FROM business_expenses
 UNION ALL
 SELECT id,workspace_id,actor_membership_id,actor_name,actor_employee_id,'Supplier purchase',supplier_name||CASE WHEN notes<>'' THEN ' · '||notes ELSE '' END,amount_minor,expense_date,created_at,'inventory' FROM all_supplier_spending;
UPDATE app_metadata SET value='12' WHERE key='schema_version';
