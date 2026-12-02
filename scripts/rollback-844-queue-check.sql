-- #844 may have left delivery work that the previous API cannot finish safely.
-- Return counts only. psql runs this with default_transaction_read_only=on.
SELECT
  (SELECT count(*) FROM public.clients
   WHERE amo_delivery IS NOT NULL
     AND (amo_delivery->>'state') IS DISTINCT FROM 'CONFIRMED'),
  (SELECT count(*) FROM public.fixation_requests r
   WHERE r.phase = 'MUTATING' AND r.state <> 'COMPLETED'
     AND (r.state = 'PROCESSING' OR EXISTS (
       SELECT 1 FROM public.clients c
       WHERE c.fixation_request_id = r.id AND c.amo_delivery IS NOT NULL
     ) OR (r.error_code = 'AMO_DELIVERY_UNCONFIRMED' AND EXISTS (
       SELECT 1 FROM public.clients c WHERE c.fixation_request_id = r.id
         AND c.amo_lead_id IS NOT NULL AND c.amo_sync_status = 'SYNCED'
     ) AND r.updated_at >= (
       SELECT max(finished_at) FROM public._prisma_migrations
       WHERE migration_name = '20261120000100_fixation_delivery_receipts'
         AND rolled_back_at IS NULL
     ))));
