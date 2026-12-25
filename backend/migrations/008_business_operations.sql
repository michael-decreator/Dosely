CREATE TABLE business_sales (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 request_id TEXT NOT NULL, request_hash TEXT NOT NULL, invoice TEXT NOT NULL UNIQUE,
 actor_membership_id TEXT NOT NULL REFERENCES memberships(id), actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL,
 customer TEXT NOT NULL, payment TEXT NOT NULL CHECK(payment IN ('Cash','Mobile money','Card','Other')),
 currency TEXT NOT NULL, subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor>=0),
 discount_minor INTEGER NOT NULL CHECK(discount_minor>=0 AND discount_minor<=subtotal_minor),
 total_minor INTEGER NOT NULL CHECK(total_minor=subtotal_minor-discount_minor),
 cost_minor INTEGER CHECK(cost_minor>=0), created_at TEXT NOT NULL,
 UNIQUE(workspace_id,request_id), UNIQUE(workspace_id,id)
);
CREATE INDEX business_sales_period ON business_sales(workspace_id,created_at);
CREATE TABLE business_sale_lines (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, sale_id TEXT NOT NULL, item_id TEXT NOT NULL,
 name TEXT NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
 unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor>=0), cost_minor INTEGER CHECK(cost_minor>=0),
 FOREIGN KEY(workspace_id,sale_id) REFERENCES business_sales(workspace_id,id),
 FOREIGN KEY(workspace_id,item_id) REFERENCES catalogue_items(workspace_id,id)
);
CREATE TABLE business_sale_picks (
 id TEXT PRIMARY KEY, line_id TEXT NOT NULL REFERENCES business_sale_lines(id), stock_id TEXT NOT NULL REFERENCES catalogue_batches(id),
 expiry_date TEXT, quantity INTEGER NOT NULL CHECK(quantity>0), unit_cost_minor INTEGER
);
CREATE TABLE business_expenses (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_membership_id TEXT NOT NULL REFERENCES memberships(id),
 actor_name TEXT NOT NULL, actor_employee_id TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0), expense_date TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX business_expenses_period ON business_expenses(workspace_id,expense_date);
CREATE TRIGGER business_sales_no_update BEFORE UPDATE ON business_sales BEGIN SELECT RAISE(ABORT,'Sales are append only'); END;
CREATE TRIGGER business_sales_no_delete BEFORE DELETE ON business_sales BEGIN SELECT RAISE(ABORT,'Sales are append only'); END;
CREATE TRIGGER business_lines_no_update BEFORE UPDATE ON business_sale_lines BEGIN SELECT RAISE(ABORT,'Sale lines are append only'); END;
CREATE TRIGGER business_lines_no_delete BEFORE DELETE ON business_sale_lines BEGIN SELECT RAISE(ABORT,'Sale lines are append only'); END;
CREATE TRIGGER business_picks_no_update BEFORE UPDATE ON business_sale_picks BEGIN SELECT RAISE(ABORT,'Sale allocations are append only'); END;
CREATE TRIGGER business_picks_no_delete BEFORE DELETE ON business_sale_picks BEGIN SELECT RAISE(ABORT,'Sale allocations are append only'); END;
CREATE TRIGGER business_expenses_no_update BEFORE UPDATE ON business_expenses BEGIN SELECT RAISE(ABORT,'Expenses are append only'); END;
CREATE TRIGGER business_expenses_no_delete BEFORE DELETE ON business_expenses BEGIN SELECT RAISE(ABORT,'Expenses are append only'); END;
UPDATE app_metadata SET value='8' WHERE key='schema_version';
