-- Attach only a validated operation event; never replace an existing attachment,
-- reopen a cancelled operation, or backfill a roster for a past date.
-- The existing hashed integration token guards both new actions.
BEGIN;
CREATE OR REPLACE FUNCTION sob_private.raidhelper_discovery_state()
RETURNS jsonb LANGUAGE sql SET search_path=''
AS $body$
  WITH today AS (SELECT (now() AT TIME ZONE 'America/New_York')::date AS d),
  dates AS (
    SELECT o.operation_date AS d FROM public.sob_operations o,today
    WHERE NOT o.cancelled AND o.raid_helper_event_id IS NULL
      AND o.operation_date BETWEEN today.d AND today.d+21
    UNION
    SELECT today.d FROM today WHERE EXISTS(
      SELECT 1 FROM public.sob_elements e WHERE e.kind='company' AND e.active AND e.operation_weekday=extract(dow FROM today.d)
    ) AND NOT EXISTS(SELECT 1 FROM public.sob_operations o WHERE o.operation_date=today.d)
  )
  SELECT jsonb_build_object('dates',coalesce(jsonb_agg(d ORDER BY d),'[]'::jsonb)) FROM dates;
$body$;
REVOKE ALL ON FUNCTION sob_private.raidhelper_discovery_state() FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION sob_private.raidhelper_discover(p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $body$
DECLARE
  r jsonb;
  eventid text;
  event_day date;
  start_at timestamptz;
  today date:=(now() AT TIME ZONE 'America/New_York')::date;
  company public.sob_elements%ROWTYPE;
  op public.sob_operations%ROWTYPE;
  oid uuid;
  attached int:=0;
  existing int:=0;
  deferred int:=0;
  skipped int:=0;
BEGIN
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events)>100 THEN
    RAISE EXCEPTION 'Expected at most 100 discovery candidates';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_events) x WHERE
    coalesce(x->>'event_id','') !~ '^[0-9]{17,20}$' OR coalesce(x->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
    OR coalesce(x->>'starts_at','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$'
    OR coalesce(x->>'template_id','') !~ '^[A-Za-z0-9_-]{1,100}$')
    OR (SELECT count(DISTINCT x->>'event_id') FROM jsonb_array_elements(p_events) x)<>jsonb_array_length(p_events)
    OR (SELECT count(DISTINCT x->>'date') FROM jsonb_array_elements(p_events) x)<>jsonb_array_length(p_events) THEN
    RAISE EXCEPTION 'Invalid or ambiguous discovery candidates';
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_events) ORDER BY value->>'date' LOOP
    eventid:=r->>'event_id';event_day:=(r->>'date')::date;start_at:=(r->>'starts_at')::timestamptz;
    IF event_day<today OR event_day>today+21 OR (start_at AT TIME ZONE 'America/New_York')::date<>event_day THEN
      skipped:=skipped+1;CONTINUE;
    END IF;
    IF (SELECT count(*) FROM public.sob_elements e WHERE e.kind='company' AND e.active AND e.operation_weekday=extract(dow FROM event_day))<>1 THEN
      skipped:=skipped+1;CONTINUE;
    END IF;
    SELECT * INTO company FROM public.sob_elements e WHERE e.kind='company' AND e.active AND e.operation_weekday=extract(dow FROM event_day);
    IF company.operation_time IS NULL OR date_trunc('minute',start_at AT TIME ZONE coalesce(company.operation_timezone,'America/New_York')) IS DISTINCT FROM date_trunc('minute',event_day+company.operation_time) THEN
      skipped:=skipped+1;CONTINUE;
    END IF;
    PERFORM pg_advisory_xact_lock(88132,(event_day-date '2000-01-01'));
    SELECT * INTO op FROM public.sob_operations o WHERE o.operation_date=event_day FOR UPDATE;
    IF op.id IS NOT NULL AND (op.cancelled OR op.scheduled_company_id IS DISTINCT FROM company.id) THEN skipped:=skipped+1;CONTINUE;END IF;
    IF op.id IS NOT NULL AND op.raid_helper_event_id IS NOT NULL THEN
      IF op.raid_helper_event_id=eventid THEN existing:=existing+1;ELSE skipped:=skipped+1;END IF;
      CONTINUE;
    END IF;
    IF EXISTS(SELECT 1 FROM public.sob_operations o WHERE o.raid_helper_event_id=eventid) THEN skipped:=skipped+1;CONTINUE;END IF;
    IF op.id IS NULL THEN
      IF event_day>today THEN deferred:=deferred+1;CONTINUE;END IF;
      -- Avoid creating a roster during an explicitly announced stand-down.
      IF EXISTS(SELECT 1 FROM public.sob_calendar_events c WHERE c.status='Scheduled' AND c.visibility='Community'
        AND (c.event_type='Stand-down' OR lower(c.title) ~ 'stand[ -]?down') AND start_at BETWEEN c.starts_at AND coalesce(c.ends_at,c.starts_at)) THEN
        skipped:=skipped+1;CONTINUE;
      END IF;
      oid:=sob_private.ensure_operation(event_day);
    ELSE oid:=op.id;END IF;
    UPDATE public.sob_operations SET raid_helper_event_id=eventid WHERE id=oid AND raid_helper_event_id IS NULL AND NOT cancelled;
    IF FOUND THEN
      attached:=attached+1;
      INSERT INTO public.sob_audit_log(action,target_type,target_id,after_value)
      VALUES('raidhelper.discovered','operation',oid::text,jsonb_build_object('event_id',eventid,'date',event_day,'template_id',r->>'template_id'));
    ELSE skipped:=skipped+1;END IF;
  END LOOP;
  RETURN jsonb_build_object('saved',true,'attached',attached,'existing',existing,'deferred',deferred,'skipped',skipped);
END
$body$;
REVOKE ALL ON FUNCTION sob_private.raidhelper_discover(jsonb) FROM public,anon,authenticated;

-- Keep the existing token verification and endpoint signature intact.
DO $patch$
DECLARE
  definition text;
  marker constant text := 'IF p_action=''list'' THEN';
  addition constant text := 'IF p_action=''discovery_state'' THEN RETURN sob_private.raidhelper_discovery_state(); END IF; IF p_action=''discover'' THEN RETURN sob_private.raidhelper_discover(p_data->''events''); END IF; ';
  marker_pos int;
BEGIN
  SELECT pg_get_functiondef('public.sob_raidhelper_sync(text,text,jsonb)'::regprocedure) INTO STRICT definition;
  IF strpos(definition,'sob_private.raidhelper_discover(p_data')>0 THEN RETURN; END IF;
  marker_pos:=strpos(definition,marker);
  IF marker_pos=0 OR strpos(definition,'Sync authorization failed')=0 OR strpos(definition,'Sync authorization failed')>marker_pos THEN
    RAISE EXCEPTION 'Unexpected Raid-Helper sync definition; aborting discovery upgrade';
  END IF;
  EXECUTE overlay(definition placing addition||marker from marker_pos for length(marker));
END
$patch$;
COMMIT;
