-- Schedule a delivery attempt only if there is queued activity and the
-- administrator has configured the matching Vault secret. No token in job SQL.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
SELECT cron.schedule('sob-discord-activity-delivery','* * * * *',$job$
  SELECT net.http_post(
    url := 'https://eszqaaonqtlqsohzscwx.supabase.co/functions/v1/sob-discord',
    headers := jsonb_build_object('Content-Type','application/json','x-sob-worker-key',s.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) FROM vault.decrypted_secrets s
  WHERE s.name='sob_discord_worker_secret' AND char_length(s.decrypted_secret)>=32
    AND EXISTS(SELECT 1 FROM sob_private.discord_outbox o WHERE o.delivered_at IS NULL
      AND o.available_at<=now() AND (o.leased_until IS NULL OR o.leased_until<now()));
$job$);
