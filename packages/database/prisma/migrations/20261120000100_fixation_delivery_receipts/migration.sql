-- Existing records remain unverified. Never backfill successful CRM delivery
-- from a local uniqueness verdict or the legacy SYNCED default.
ALTER TABLE "clients" ADD COLUMN "amo_delivery" JSONB;
