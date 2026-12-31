-- Keep the durable worker secret out of pg_net request headers. The scheduler
-- sends only a short-lived HMAC of a timestamp and a fixed delivery purpose.
SELECT cron.schedule('sob-discord-activity-delivery','* * * * *',$job$
  SELECT net.http_post(
    url := 'https://eszqaaonqtlqsohzscwx.supabase.co/functions/v1/sob-discord',
    headers := jsonb_build_object('Content-Type','application/json','x-sob-worker-timestamp',t.stamp,
      'x-sob-worker-signature',encode(extensions.hmac('sob-discord-delivery:'||t.stamp,s.decrypted_secret,'sha256'),'hex')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) FROM vault.decrypted_secrets s
  CROSS JOIN LATERAL (SELECT floor(extract(epoch FROM clock_timestamp()))::bigint::text AS stamp) t
  WHERE s.name='sob_discord_worker_secret' AND char_length(s.decrypted_secret)>=32
    AND EXISTS(SELECT 1 FROM sob_private.discord_outbox o WHERE o.delivered_at IS NULL
      AND o.available_at<=now() AND (o.leased_until IS NULL OR o.leased_until<now()));
$job$);
