-- Preserve historical receipts; cash tender was not recorded before this migration.
ALTER TABLE business_sales ADD COLUMN cash_received_minor INTEGER
 CHECK(cash_received_minor IS NULL OR (typeof(cash_received_minor)='integer' AND cash_received_minor BETWEEN 0 AND 100000000000));
ALTER TABLE business_sales ADD COLUMN change_minor INTEGER
 CHECK(change_minor IS NULL OR (typeof(change_minor)='integer' AND change_minor BETWEEN 0 AND 100000000000));
CREATE TRIGGER business_cash_checkout_guard BEFORE INSERT ON business_sales
WHEN NEW.customer<>'' OR NEW.discount_minor<>0
 OR (NEW.payment='Cash' AND (NEW.cash_received_minor IS NULL OR NEW.change_minor IS NULL
 OR NEW.cash_received_minor<NEW.total_minor OR NEW.change_minor<>NEW.cash_received_minor-NEW.total_minor))
 OR (NEW.payment<>'Cash' AND (NEW.cash_received_minor IS NOT NULL OR NEW.change_minor IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'Invalid cash checkout'); END;
UPDATE app_metadata SET value='9' WHERE key='schema_version';
