-- Interprova — migration 015_stripe_provider.sql
--
-- Follows 014. Adds 'stripe' to the payment provider list on the three tables
-- that carry it. The value goes at the END of each ENUM, which MySQL applies
-- without rewriting the table, and re-running the statement changes nothing —
-- so applying the file on every deploy (scripts/deploy.sh) is safe.

ALTER TABLE `subscriptions`
  MODIFY COLUMN `provider` ENUM('easykash','paymob','google_play','manual','stripe') NOT NULL DEFAULT 'easykash';

ALTER TABLE `payments`
  MODIFY COLUMN `provider` ENUM('easykash','paymob','google_play','manual','stripe') NOT NULL DEFAULT 'easykash';

ALTER TABLE `webhook_events`
  MODIFY COLUMN `provider` ENUM('easykash','paymob','google_play','manual','stripe') NOT NULL;

-- ========================================================== verification
SELECT 'migration 015 applied' AS result;
SELECT COUNT(*) AS provider_columns_with_stripe
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'provider'
  AND TABLE_NAME IN ('subscriptions', 'payments', 'webhook_events')
  AND COLUMN_TYPE LIKE '%''stripe''%';
