-- Shared public event feed + verified-member calendar. No personnel data exported.
BEGIN;
ALTER TABLE public.sob_calendar_events ADD COLUMN IF NOT EXISTS external_url text;

CREATE OR REPLACE FUNCTION sob_private.calendar_read()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $body$
DECLARE
  ctx jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  ctx := sob_private.get_access_context();
  IF coalesce(ctx->>'state','') NOT IN ('Administrator','Member') THEN
    RAISE EXCEPTION 'Current member access required' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('events',(
    SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY starts_at,id),'[]'::jsonb)
    FROM (
      SELECT id::text,title,event_type,starts_at,ends_at,all_day,description,source,external_url,(SELECT o.id::text FROM public.sob_operations o WHERE o.calendar_event_id=sob_calendar_events.id AND NOT o.cancelled) AS operation_id
      FROM public.sob_calendar_events
      WHERE visibility='Community' AND status='Scheduled'
      AND coalesce(ends_at,starts_at)>=now()-interval '90 days'
      AND starts_at<now()+interval '370 days'
      UNION ALL
      SELECT 'operation-'||o.id::text,coalesce(e.name,'Brigade')||' Operation','Operation',
        (o.operation_date+coalesce(e.operation_time,time '19:00')) AT TIME ZONE coalesce(e.operation_timezone,'America/New_York'),
        NULL::timestamptz,false,NULL::text,'Attendance',NULL::text,o.id::text
      FROM public.sob_operations o
      LEFT JOIN public.sob_elements e ON e.id=o.scheduled_company_id
      WHERE NOT o.cancelled AND o.operation_date BETWEEN current_date-90 AND current_date+370 AND NOT EXISTS (
        SELECT 1 FROM public.sob_calendar_events c WHERE c.id=o.calendar_event_id AND c.visibility='Community' AND c.status='Scheduled'
      )
    ) e
  ));
END
$body$;
REVOKE ALL ON FUNCTION sob_private.calendar_read() FROM public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.sob_calendar_read()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $body$ SELECT sob_private.calendar_read(); $body$;
-- The existing portal convention grants the private function to authenticated
-- for its invoker wrapper; its own auth check gates all reads.
GRANT EXECUTE ON FUNCTION sob_private.calendar_read() TO authenticated;
REVOKE ALL ON FUNCTION public.sob_calendar_read() FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sob_calendar_read() TO authenticated;

-- The trusted server job uses the already configured revocable integration
-- token, never a service-role key. This endpoint can only change its own
-- Community feed rows, not attendance, private events or member records.
CREATE OR REPLACE FUNCTION public.sob_calendar_sync(p_secret text,p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $body$
DECLARE
  hash text;
  changed int;
BEGIN
  hash:=(SELECT value#>>'{}' FROM public.sob_settings WHERE key='raidhelper_sync_hash');
  IF hash IS NULL OR p_secret IS NULL OR p_secret !~ '^[a-f0-9]{64}$' OR encode(sha256(convert_to(p_secret,'UTF8')),'hex')<>hash THEN
    RAISE EXCEPTION 'Sync authorization failed' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events)>500 THEN
    RAISE EXCEPTION 'Expected at most 500 calendar events';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_events) r WHERE
    coalesce(r->>'id','') !~ '^(manual|discord)-[A-Za-z0-9_-]{1,100}$'
    OR char_length(btrim(coalesce(r->>'title',''))) NOT BETWEEN 1 AND 200
    OR coalesce(r->>'starts_at','') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$'
    OR (r->>'ends_at' IS NOT NULL AND (r->>'ends_at' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$' OR (r->>'ends_at')::timestamptz < (r->>'starts_at')::timestamptz))
    OR char_length(coalesce(r->>'description',''))>2000
    OR (r->>'link' IS NOT NULL AND (r->>'link' !~ '^https://[^[:space:]]+$' OR char_length(r->>'link')>500))
  ) OR (SELECT count(DISTINCT r->>'id') FROM jsonb_array_elements(p_events) r)<>jsonb_array_length(p_events) THEN
    RAISE EXCEPTION 'Invalid or duplicate public calendar event';
  END IF;
  PERFORM pg_advisory_xact_lock(88134);
  INSERT INTO public.sob_calendar_events(source,external_id,title,event_type,starts_at,ends_at,description,external_url,visibility,status,all_day)
  SELECT 'Knowledge Base',r->>'id',btrim(r->>'title'),
    CASE WHEN r->>'id' LIKE 'discord-%' THEN 'Discord event' ELSE 'Community event' END,
    (r->>'starts_at')::timestamptz,(r->>'ends_at')::timestamptz,r->>'description',r->>'link','Community','Scheduled',false
  FROM jsonb_array_elements(p_events) r
  ON CONFLICT(source,external_id) DO UPDATE SET
    title=excluded.title,event_type=excluded.event_type,starts_at=excluded.starts_at,ends_at=excluded.ends_at,
    description=excluded.description,external_url=excluded.external_url,status='Scheduled'
  WHERE sob_calendar_events.visibility='Community';
  GET DIAGNOSTICS changed=ROW_COUNT;
  UPDATE public.sob_calendar_events c SET status='Cancelled'
  WHERE c.source='Knowledge Base' AND c.visibility='Community' AND c.status='Scheduled'
    AND coalesce(c.ends_at,c.starts_at)>=now()
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_events) r WHERE r->>'id'=c.external_id);
  RETURN jsonb_build_object('saved',true,'events',changed);
END
$body$;
REVOKE ALL ON FUNCTION public.sob_calendar_sync(text,jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sob_calendar_sync(text,jsonb) TO anon;
COMMIT;
