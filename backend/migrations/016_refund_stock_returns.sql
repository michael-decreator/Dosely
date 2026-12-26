-- Historic refunds remain refund-only. New verified returns are recorded once.
ALTER TABLE business_refunds ADD COLUMN stock_returned INTEGER NOT NULL DEFAULT 0 CHECK(stock_returned IN (0,1));
UPDATE app_metadata SET value='16' WHERE key='schema_version';
