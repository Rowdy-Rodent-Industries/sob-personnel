-- Restrict the two newly installed scheduling/network extension schemas.
-- The scheduled worker runs as the database owner; app roles never need these.
REVOKE ALL ON SCHEMA net,cron FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA net,cron FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA net,cron FROM PUBLIC,anon,authenticated;
