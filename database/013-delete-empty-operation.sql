-- Delete mistaken, unused operation rosters only. Preserve historical records
-- and suppress automatic recreation of a deleted date unless command manually
-- creates a new roster for that date.
BEGIN;
CREATE OR REPLACE FUNCTION sob_private.operation_delete_blocker(p_operation uuid)
RETURNS text LANGUAGE plpgsql SET search_path=''
AS $body$
DECLARE op public.sob_operations%ROWTYPE;
BEGIN
  SELECT * INTO op FROM public.sob_operations WHERE id=p_operation;
  IF op.id IS NULL THEN RETURN 'Operation not found'; END IF;
  IF op.state IS DISTINCT FROM 'Draft' OR EXISTS(
    SELECT 1 FROM public.sob_attendance a WHERE a.operation_id=op.id AND (
      a.attendance IS DISTINCT FROM 'Pending' OR NOT a.scheduled OR a.source IS DISTINCT FROM 'Scheduled billet'
      OR a.submitted_at IS NOT NULL OR a.submitted_by IS NOT NULL
    )
  ) THEN RETURN 'Official attendance or walk-ins have been recorded'; END IF;
  IF EXISTS(SELECT 1 FROM public.sob_rsvp_imports r WHERE r.operation_id=op.id)
    OR EXISTS(SELECT 1 FROM public.sob_operation_rsvps r WHERE r.operation_id=op.id)
    THEN RETURN 'Raid-Helper sign-ups have been imported'; END IF;
  IF EXISTS(SELECT 1 FROM public.sob_attendance_reports r WHERE r.operation_id=op.id)
    THEN RETURN 'Attendance reports have been submitted'; END IF;
  IF EXISTS(SELECT 1 FROM public.sob_operation_scores s WHERE s.operation_id=op.id)
    THEN RETURN 'Operation scores have been recorded'; END IF;
  IF op.calendar_event_id IS NOT NULL THEN RETURN 'A separate calendar event is linked to this operation'; END IF;
  IF EXISTS(SELECT 1 FROM public.sob_monthly_rsvp_coverage c WHERE c.month_start=date_trunc('month',op.operation_date)::date AND c.complete)
    OR EXISTS(SELECT 1 FROM public.sob_monthly_compliance c WHERE c.month_start=date_trunc('month',op.operation_date)::date)
    THEN RETURN 'Monthly compliance has already been calculated'; END IF;
  RETURN NULL;
END
$body$;
REVOKE ALL ON FUNCTION sob_private.operation_delete_blocker(uuid) FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION sob_private.delete_empty_operation(p_operation uuid,p_date date,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $body$
DECLARE
  op public.sob_operations%ROWTYPE;
  reason text;
  n int;
BEGIN
  IF p_date IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'Select and confirm the operation date'; END IF;
  -- Match ensure_operation / discovery lock order (date, then operation row).
  PERFORM pg_advisory_xact_lock(88132,(p_date-date '2000-01-01'));
  SELECT * INTO op FROM public.sob_operations WHERE id=p_operation AND operation_date=p_date FOR UPDATE;
  IF op.id IS NULL THEN RAISE EXCEPTION 'Operation date changed or roster no longer exists'; END IF;
  reason:=sob_private.operation_delete_blocker(op.id);
  IF reason IS NOT NULL THEN RAISE EXCEPTION '%; cancel the operation instead',reason; END IF;
  DELETE FROM public.sob_attendance WHERE operation_id=op.id AND scheduled AND attendance='Pending'
    AND source='Scheduled billet' AND submitted_at IS NULL AND submitted_by IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  DELETE FROM public.sob_operations WHERE id=op.id;
  INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
  VALUES(p_actor,'operation.deleted','operation',op.id::text,
    jsonb_build_object('operation_date',op.operation_date,'company_id',op.scheduled_company_id,'raid_helper_event_id',op.raid_helper_event_id,'state',op.state,'cancelled',op.cancelled),
    jsonb_build_object('operation_date',op.operation_date,'removed_pending_slots',n,'suppress_auto_discovery',true));
  RETURN jsonb_build_object('saved',true,'deleted',true,'date',p_date);
END
$body$;
REVOKE ALL ON FUNCTION sob_private.delete_empty_operation(uuid,date,uuid) FROM public,anon,authenticated;

DO $patch$
DECLARE
  definition text;
  marker constant text := 'oid:=(p_data->>''operation_id'')::uuid;';
  detail_marker constant text := '''administrator'',admin,''day_elements'',day_elements,';
  tombstone constant text := 'EXISTS(SELECT 1 FROM public.sob_audit_log a WHERE a.action=''operation.deleted'' AND a.after_value->>''operation_date''=';
  discover_marker constant text := 'IF op.id IS NULL THEN';
  state_marker constant text := 'AND NOT EXISTS(SELECT 1 FROM public.sob_operations o WHERE o.operation_date=today.d)';
BEGIN
  SELECT pg_get_functiondef('sob_private.attendance_portal(text,jsonb)'::regprocedure) INTO STRICT definition;
  IF strpos(definition,'sob_private.delete_empty_operation(')=0 THEN
    IF strpos(definition,marker)=0 OR strpos(definition,detail_marker)=0 THEN RAISE EXCEPTION 'Unexpected attendance RPC version'; END IF;
    definition:=replace(definition,marker,
      'IF p_action=''delete'' THEN IF NOT command THEN RAISE EXCEPTION ''Brigade command required'' USING ERRCODE=''42501''; END IF; IF coalesce(p_data->>''confirmed'','''')<>''true'' THEN RAISE EXCEPTION ''Confirm deletion''; END IF; RETURN sob_private.delete_empty_operation((p_data->>''operation_id'')::uuid,(p_data->>''date'')::date,actor); END IF; '||marker);
    definition:=replace(definition,detail_marker,detail_marker||
      '''can_delete'',command AND sob_private.operation_delete_blocker(oid) IS NULL,''delete_blocked'',CASE WHEN command THEN sob_private.operation_delete_blocker(oid) END,');
    EXECUTE definition;
  END IF;

  -- The live discovery mutation checks the audit tombstone while holding the
  -- date lock. Manual recreation remains possible and makes the existing
  -- roster eligible to attach again.
  SELECT pg_get_functiondef('sob_private.raidhelper_discover(jsonb)'::regprocedure) INTO STRICT definition;
  IF strpos(definition,'operation.deleted')=0 THEN
    IF strpos(definition,discover_marker)=0 THEN RAISE EXCEPTION 'Unexpected discovery function version'; END IF;
    EXECUTE replace(definition,discover_marker,discover_marker||
      ' IF '||tombstone||'event_day::text) THEN skipped:=skipped+1;CONTINUE;END IF;');
  END IF;
  SELECT pg_get_functiondef('sob_private.raidhelper_discovery_state()'::regprocedure) INTO STRICT definition;
  IF strpos(definition,'operation.deleted')=0 THEN
    IF strpos(definition,state_marker)=0 THEN RAISE EXCEPTION 'Unexpected discovery-state function version'; END IF;
    EXECUTE replace(definition,state_marker,state_marker||' AND NOT '||tombstone||'today.d::text)');
  END IF;
END
$patch$;
COMMIT;
