-- Each receipt has its own expiry information. Never assume expiry from product SKU.
ALTER TABLE catalogue_items ADD COLUMN expiry_policy TEXT NOT NULL DEFAULT 'unclassified'
 CHECK(expiry_policy IN ('unclassified','dated','none'));

CREATE TABLE catalogue_batches (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 item_id TEXT NOT NULL,
 lot_number TEXT,
 shelf_location TEXT NOT NULL DEFAULT '',
 expiry_kind TEXT NOT NULL CHECK(expiry_kind IN ('unknown','dated','none')),
 expiry_date TEXT,
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 0 AND 100000000),
 received_quantity INTEGER NOT NULL CHECK(received_quantity BETWEEN 0 AND 100000000),
 unit_cost_minor INTEGER CHECK(unit_cost_minor BETWEEN 0 AND 100000000),
 created_at TEXT NOT NULL,
 UNIQUE(workspace_id,id),
 FOREIGN KEY(workspace_id,item_id) REFERENCES catalogue_items(workspace_id,id),
 CHECK((expiry_kind='dated' AND expiry_date IS NOT NULL AND length(expiry_date)=10 AND lot_number IS NOT NULL AND length(trim(lot_number))>0)
 OR (expiry_kind IN ('unknown','none') AND expiry_date IS NULL))
);
CREATE INDEX catalogue_batch_item ON catalogue_batches(workspace_id,item_id,expiry_date,created_at);
-- Preserve exact recorded quantities from Phase 7.1; migration cannot infer actual lots.
INSERT INTO catalogue_batches(id,workspace_id,item_id,expiry_kind,quantity,received_quantity,created_at)
 SELECT lower(hex(randomblob(16))),workspace_id,item_id,'unknown',SUM(delta),SUM(delta),CURRENT_TIMESTAMP
 FROM catalogue_stock_movements GROUP BY workspace_id,item_id HAVING SUM(delta)>0;
ALTER TABLE catalogue_stock_movements ADD COLUMN batch_id TEXT REFERENCES catalogue_batches(id);
UPDATE app_metadata SET value='7' WHERE key='schema_version';
