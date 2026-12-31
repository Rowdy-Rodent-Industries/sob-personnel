-- Attendance-only authorization derived from an active billet, plus existing explicit grants.
CREATE OR REPLACE FUNCTION sob_private.attendance_scope_roots(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT ARRAY(
    SELECT r.scope_element_id FROM public.sob_account_roles r
    JOIN public.sob_elements e ON e.id=r.scope_element_id
    WHERE r.account_id=p_actor AND r.role_id='leadership' AND r.revoked_at IS NULL AND e.active
    UNION
    SELECT CASE WHEN e.kind='squad' THEN e.id ELSE parent.id END
    FROM public.sob_discord_accounts a
    JOIN public.sob_personnel p ON p.id=a.personnel_id
    JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id AND s.active
    JOIN public.sob_elements e ON e.id=s.element_id AND e.active
    JOIN public.sob_elements parent ON parent.id=e.parent_id AND parent.active
    WHERE a.id=p_actor AND a.auth_user_id IS NOT NULL AND p.status IN ('Active','LOA')
      AND (
        (e.kind='squad' AND parent.kind='platoon' AND s.title='Squad Lead')
        OR (e.kind='headquarters' AND parent.kind='platoon' AND s.title IN ('Platoon CO','Platoon XO'))
        OR (e.kind='headquarters' AND parent.kind='company' AND s.title IN ('Company CO','Company XO'))
      )
  );
$$;
REVOKE ALL ON FUNCTION sob_private.attendance_scope_roots(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sob_private.attendance_scope_elements(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path TO ''
AS $$
  WITH RECURSIVE tree(id) AS (
    SELECT unnest(sob_private.attendance_scope_roots(p_actor))
    UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
  ) SELECT ARRAY(SELECT id FROM tree);
$$;
REVOKE ALL ON FUNCTION sob_private.attendance_scope_elements(uuid) FROM PUBLIC, anon, authenticated;

INSERT INTO public.sob_roles(id,name) VALUES ('s_shop_lead','S-Shop Lead')
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION sob_private.attendance_portal(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  DECLARE ctx jsonb; actor uuid; admin boolean; command boolean; roots text[]; scoped text[];
    day_elements text[]; oid uuid; pid uuid; rid uuid; old_element text; actual text; att text; guest text;
    op public.sob_operations%ROWTYPE; report public.sob_attendance_reports%ROWTYPE; day_value date; token text; eventid text;
    today date:=(now() AT TIME ZONE 'America/New_York')::date; month_value date;
  BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    ctx:=sob_private.get_access_context();
    IF coalesce(ctx->>'state','') NOT IN ('Administrator','Member') THEN RAISE EXCEPTION 'Current member required'; END IF;
    actor:=(SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
    IF actor IS NULL THEN RAISE EXCEPTION 'Verified account required'; END IF;
    admin:=ctx->>'state'='Administrator' AND EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='administrator' AND scope_element_id IS NULL AND revoked_at IS NULL);
    roots:=sob_private.attendance_scope_roots(actor);
    scoped:=sob_private.attendance_scope_elements(actor);
    command:=admin OR EXISTS(SELECT 1 FROM public.sob_elements WHERE id=ANY(roots) AND kind='brigade');

    IF p_action='operations' THEN
      RETURN jsonb_build_object('command',command,'leader',command OR cardinality(roots)>0,'operations',
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'date',o.operation_date,'company',e.name,'cancelled',o.cancelled,'state',o.state,'event_id',CASE WHEN command OR o.scheduled_company_id=ANY(scoped) THEN o.raid_helper_event_id ELSE NULL END,'sync',coalesce((SELECT CASE WHEN i.complete_snapshot THEN 'Finalized' ELSE 'Imported' END FROM public.sob_rsvp_imports i WHERE i.operation_id=o.id ORDER BY i.imported_at DESC,i.id DESC LIMIT 1),'Not imported')) ORDER BY o.operation_date DESC),'[]'::jsonb)
          FROM public.sob_operations o LEFT JOIN public.sob_elements e ON e.id=o.scheduled_company_id));
    ELSIF p_action='create' THEN
      day_value:=(p_data->>'date')::date;
      IF day_value IS NULL OR day_value<today-365 OR day_value>today+90 THEN RAISE EXCEPTION 'Choose a recent or upcoming operation date'; END IF;
      IF NOT command AND NOT EXISTS(SELECT 1 FROM public.sob_elements e WHERE e.id=ANY(scoped) AND e.kind='company' AND e.operation_weekday=extract(dow FROM day_value)) THEN RAISE EXCEPTION 'Company leadership must create the operation'; END IF;
      oid:=sob_private.ensure_operation(day_value);
      RETURN jsonb_build_object('saved',true,'id',oid);
    ELSIF p_action='rotate_sync' THEN
      IF NOT admin THEN RAISE EXCEPTION 'Administrator access required'; END IF;
      token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
      INSERT INTO public.sob_settings(key,value,updated_by) VALUES('raidhelper_sync_hash',to_jsonb(encode(sha256(convert_to(token,'UTF8')),'hex')),actor)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=clock_timestamp(),updated_by=actor;
      RETURN jsonb_build_object('secret',token);
    ELSIF p_action IN ('strikes','confirm_month') THEN
      IF NOT command THEN RAISE EXCEPTION 'Brigade command required'; END IF;
      IF p_action='confirm_month' THEN
        month_value:=(p_data->>'month')::date;
        IF month_value IS NULL OR extract(day FROM month_value)<>1 OR month_value>=date_trunc('month',today)::date OR coalesce(p_data->>'confirmed','')<>'true' THEN RAISE EXCEPTION 'Confirm a completed month'; END IF;
        IF NOT EXISTS(SELECT 1 FROM public.sob_operations o WHERE o.operation_date>=month_value AND o.operation_date<month_value+interval '1 month') OR EXISTS(
          SELECT 1 FROM public.sob_operations o WHERE o.operation_date>=month_value AND o.operation_date<month_value+interval '1 month' AND NOT o.cancelled
          AND NOT coalesce((SELECT complete_snapshot FROM public.sob_rsvp_imports i WHERE i.operation_id=o.id ORDER BY imported_at DESC,id DESC LIMIT 1),false)
        ) THEN RAISE EXCEPTION 'Finalize all recorded operations first'; END IF;
        INSERT INTO public.sob_monthly_rsvp_coverage(month_start,complete,confirmed_at,confirmed_by) VALUES(month_value,true,clock_timestamp(),actor)
          ON CONFLICT(month_start) DO UPDATE SET complete=true,confirmed_at=excluded.confirmed_at,confirmed_by=actor;
      END IF;
      PERFORM sob_private.recalculate_compliance();
      RETURN jsonb_build_object('saved',true,'register',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'number',p.personnel_number,'status',p.status,
        'strikes',coalesce((SELECT c.consecutive_strikes FROM public.sob_monthly_compliance c WHERE c.personnel_id=p.id ORDER BY c.month_start DESC LIMIT 1),0),
        'last_result',(SELECT c.result FROM public.sob_monthly_compliance c WHERE c.personnel_id=p.id ORDER BY c.month_start DESC LIMIT 1),
        'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('month',c.month_start,'responses',c.responses,'result',c.result,'strikes',c.consecutive_strikes) ORDER BY c.month_start DESC),'[]'::jsonb) FROM public.sob_monthly_compliance c WHERE c.personnel_id=p.id),
        'responses',(SELECT count(DISTINCT r.operation_id) FROM public.sob_operation_rsvps r JOIN public.sob_operations o ON o.id=r.operation_id JOIN public.sob_discord_accounts a ON a.id=r.discord_account_id WHERE a.personnel_id=p.id AND date_trunc('month',o.operation_date)=date_trunc('month',today) AND NOT o.cancelled AND r.signup IN ('Signed up','Tentative','Declined'))) ORDER BY p.name),'[]'::jsonb) FROM public.sob_personnel p WHERE p.status NOT IN ('Discharged','Retired')));
    END IF;
    IF p_action='delete' THEN IF NOT command THEN RAISE EXCEPTION 'Brigade command required' USING ERRCODE='42501'; END IF; IF coalesce(p_data->>'confirmed','')<>'true' THEN RAISE EXCEPTION 'Confirm deletion'; END IF; RETURN sob_private.delete_empty_operation((p_data->>'operation_id')::uuid,(p_data->>'date')::date,actor); END IF; oid:=(p_data->>'operation_id')::uuid;
    IF p_action<>'detail' THEN PERFORM 1 FROM public.sob_operations WHERE id=oid FOR UPDATE; END IF;
    op:=(SELECT o FROM public.sob_operations o WHERE o.id=oid);
    IF op.id IS NULL THEN RAISE EXCEPTION 'Operation not found'; END IF;
    day_elements:=ARRAY(WITH RECURSIVE tree(id) AS (SELECT id FROM public.sob_elements WHERE active AND (id=op.scheduled_company_id OR id='brigade-hq') UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active) SELECT id FROM tree);
    IF p_action='detail' THEN
      RETURN jsonb_build_object('date',op.operation_date,'cancelled',op.cancelled,'can_attach',command OR op.scheduled_company_id=ANY(scoped),'command',command,'administrator',admin,'day_elements',day_elements,'can_delete',command AND sob_private.operation_delete_blocker(oid) IS NULL,'delete_blocked',CASE WHEN command THEN sob_private.operation_delete_blocker(oid) END,
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',p.id,'name',p.name,'number',p.personnel_number,'scheduled',a.scheduled,'original_element',a.original_element_id,'original_label',a.original_element_label,'billet',a.scheduled_billet_label,'actual_element',a.actual_element_id,'attendance',a.attendance,
        'signup',coalesce((SELECT r.signup FROM public.sob_operation_rsvps r JOIN public.sob_discord_accounts d ON d.id=r.discord_account_id WHERE r.operation_id=oid AND d.personnel_id=p.id),'No response'),'source',a.source,'can_edit',command OR coalesce(a.actual_element_id=ANY(scoped),false) OR (coalesce(a.original_element_id=ANY(scoped),false) AND a.original_element_id=ANY(day_elements)) OR (a.actual_element_id IS NULL AND NOT a.scheduled AND op.scheduled_company_id=ANY(scoped))) ORDER BY p.name),'[]'::jsonb)
        FROM public.sob_attendance a JOIN public.sob_personnel p ON p.id=a.personnel_id WHERE a.operation_id=oid AND (command OR (cardinality(roots)>0 AND (a.actual_element_id=ANY(scoped) OR (a.original_element_id=ANY(scoped) AND a.original_element_id=ANY(day_elements)) OR (a.actual_element_id IS NULL AND NOT a.scheduled AND op.scheduled_company_id=ANY(scoped)))) OR (cardinality(roots)=0 AND p.id=(SELECT personnel_id FROM public.sob_discord_accounts WHERE id=actor)))),
        'reports',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'personnel_id',r.personnel_id,'name',coalesce(p.name,r.guest_name),'actual_element',r.actual_element_id,'attendance',r.attendance,'state',r.state,'can_review',command OR r.actual_element_id=ANY(scoped)) ORDER BY r.submitted_at DESC),'[]'::jsonb) FROM public.sob_attendance_reports r LEFT JOIN public.sob_personnel p ON p.id=r.personnel_id WHERE r.operation_id=oid AND (r.submitted_by=actor OR command OR r.actual_element_id=ANY(scoped))),
        'unmatched_count',CASE WHEN command OR op.scheduled_company_id=ANY(scoped) THEN (SELECT count(*) FROM public.sob_operation_rsvps r JOIN public.sob_discord_accounts a ON a.id=r.discord_account_id WHERE r.operation_id=oid AND a.personnel_id IS NULL) ELSE NULL END);
    ELSIF p_action='cancel' THEN
      IF NOT command THEN RAISE EXCEPTION 'Brigade command required'; END IF;
      UPDATE public.sob_operations SET cancelled=coalesce((p_data->>'cancelled')::boolean,false) WHERE id=oid;
    ELSE
      IF op.cancelled THEN RAISE EXCEPTION 'Operation cancelled'; END IF;
      IF p_action='attach' THEN
        IF NOT command AND NOT coalesce(op.scheduled_company_id=ANY(scoped),false) THEN RAISE EXCEPTION 'Company leadership required'; END IF;
        eventid:=p_data->>'event_id';
        IF eventid IS NULL OR eventid !~ '^[0-9]{17,20}$' THEN RAISE EXCEPTION 'Enter a Raid-Helper event ID'; END IF;
        IF op.raid_helper_event_id IS NOT NULL AND op.raid_helper_event_id<>eventid AND EXISTS(SELECT 1 FROM public.sob_rsvp_imports WHERE operation_id=oid) THEN RAISE EXCEPTION 'Imported event cannot be replaced; contact administrator'; END IF;
        UPDATE public.sob_operations SET raid_helper_event_id=eventid WHERE id=oid;
      ELSIF p_action='manual_import' THEN
        IF NOT admin THEN RAISE EXCEPTION 'Administrator required for manual RSVP imports'; END IF;
        PERFORM sob_private.import_rsvps(oid,p_data->'rows',coalesce((p_data->>'final')::boolean,false),'Manual RSVP import',actor);
      ELSIF p_action IN ('report','official','review') THEN
        IF op.operation_date>today THEN RAISE EXCEPTION 'Attendance is for today or past operations'; END IF;
        IF p_action='review' THEN
          rid:=(p_data->>'report_id')::uuid;
          PERFORM 1 FROM public.sob_attendance_reports WHERE id=rid FOR UPDATE;
          report:=(SELECT r FROM public.sob_attendance_reports r WHERE r.id=rid AND r.operation_id=oid);
          IF report.id IS NULL OR report.state<>'Pending' THEN RAISE EXCEPTION 'Report not pending'; END IF;
          IF NOT command AND NOT coalesce(report.actual_element_id=ANY(scoped),false) THEN RAISE EXCEPTION 'Report outside your scope'; END IF;
          IF coalesce(p_data->>'accept','')<>'true' THEN
            UPDATE public.sob_attendance_reports SET state='Denied',reviewed_by=actor,reviewed_at=clock_timestamp() WHERE id=rid;
            RETURN jsonb_build_object('saved',true);
          END IF;
          pid:=report.personnel_id;actual:=report.actual_element_id;att:=report.attendance;guest:=report.guest_name;
        ELSE
          pid:=nullif(p_data->>'personnel_id','')::uuid;actual:=nullif(p_data->>'actual_element','');att:=p_data->>'attendance';guest:=nullif(btrim(p_data->>'guest_name'),'');
        END IF;
        IF att IS NULL OR att NOT IN ('Present','Late','Partial','Absent','Excused','LOA') OR NOT coalesce(actual=ANY(day_elements),false) THEN RAISE EXCEPTION 'Select a valid attendance status and operation element'; END IF;
        IF pid IS NULL THEN
          IF guest IS NULL OR char_length(guest)>80 OR att NOT IN ('Present','Late','Partial') THEN RAISE EXCEPTION 'Enter a guest name and attended status'; END IF;
        ELSIF guest IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.sob_personnel WHERE id=pid AND joined_on<=op.operation_date AND status NOT IN ('Discharged','Retired')) THEN RAISE EXCEPTION 'Invalid personnel record'; END IF;
        IF p_action='report' THEN
          IF EXISTS(SELECT 1 FROM public.sob_attendance_reports r WHERE r.operation_id=oid AND r.submitted_by=actor AND r.state='Pending' AND r.personnel_id IS NOT DISTINCT FROM pid AND r.guest_name IS NOT DISTINCT FROM guest AND r.actual_element_id=actual AND r.attendance=att) THEN RAISE EXCEPTION 'This report is already pending'; END IF;
          INSERT INTO public.sob_attendance_reports(operation_id,personnel_id,guest_name,actual_element_id,attendance,submitted_by) VALUES(oid,pid,guest,actual,att,actor);
        ELSE
          IF NOT command AND NOT coalesce(actual=ANY(scoped),false) THEN RAISE EXCEPTION 'Attendance outside your scope'; END IF;
          IF pid IS NOT NULL AND NOT command AND EXISTS(SELECT 1 FROM public.sob_attendance a WHERE a.operation_id=oid AND a.personnel_id=pid AND a.attendance<>'Pending' AND NOT coalesce(a.actual_element_id=ANY(scoped),false)) THEN RAISE EXCEPTION 'A different group already finalized this member; ask brigade command to reconcile'; END IF;
          IF p_action='review' THEN UPDATE public.sob_attendance_reports SET state='Accepted',reviewed_at=clock_timestamp(),reviewed_by=actor WHERE id=rid;
          ELSIF guest IS NOT NULL THEN INSERT INTO public.sob_attendance_reports(operation_id,guest_name,actual_element_id,attendance,state,submitted_by,reviewed_by,reviewed_at) VALUES(oid,guest,actual,att,'Accepted',actor,actor,clock_timestamp()); END IF;
          IF pid IS NOT NULL THEN
            INSERT INTO public.sob_attendance(operation_id,personnel_id,original_element_id,original_element_label,actual_element_id,attendance,source,submitted_at,submitted_by)
              SELECT oid,p.id,e.id,coalesce(e.callsign,e.name),actual,att,'Walk-in',clock_timestamp(),actor FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id LEFT JOIN public.sob_elements e ON e.id=s.element_id WHERE p.id=pid
              ON CONFLICT(operation_id,personnel_id) DO UPDATE SET actual_element_id=excluded.actual_element_id,attendance=excluded.attendance,submitted_at=excluded.submitted_at,submitted_by=actor;
            UPDATE public.sob_operations SET state='Submitted' WHERE id=oid;
          END IF;
        END IF;
      ELSE RAISE EXCEPTION 'Unsupported attendance action'; END IF;
    END IF;
    INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id) VALUES(actor,'attendance.'||p_action,'operation',oid::text);
    RETURN jsonb_build_object('saved',true);
  END;
  $function$;

CREATE OR REPLACE FUNCTION public.sob_attendance_bulk(p_operation_id uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid; ctx jsonb; admin boolean; command boolean; roots text[]; scoped text[]; days text[]; op public.sob_operations%rowtype; item jsonb; pid uuid; actual text; att text; existing public.sob_attendance%rowtype; n integer:=0; seen uuid[]:=array[]::uuid[];
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 ctx:=sob_private.get_access_context();
 if coalesce(ctx->>'state','') not in ('Administrator','Member') then raise exception 'Current member required'; end if;
 select id into actor from public.sob_discord_accounts where auth_user_id=auth.uid();
 if actor is null then raise exception 'Verified account required'; end if;
 admin:=ctx->>'state'='Administrator' and exists(select 1 from public.sob_account_roles where account_id=actor and role_id='administrator' and scope_element_id is null and revoked_at is null);
 roots:=sob_private.attendance_scope_roots(actor);
 scoped:=sob_private.attendance_scope_elements(actor);
 command:=admin or exists(select 1 from public.sob_elements where id=any(roots) and kind='brigade');
 if not command and cardinality(roots)=0 then raise exception 'Leadership permission required'; end if;
 select * into op from public.sob_operations where id=p_operation_id for update;
 if op.id is null or op.cancelled or op.operation_date>(now() at time zone 'America/New_York')::date then raise exception 'Operation unavailable'; end if;
 days:=array(with recursive tree(id) as (select id from public.sob_elements where active and (id=op.scheduled_company_id or id='brigade-hq') union select e.id from public.sob_elements e join tree t on e.parent_id=t.id where e.active) select id from tree);
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>250 then raise exception 'Provide up to 250 attendance rows'; end if;
 for item in select value from jsonb_array_elements(p_rows) loop
  pid:=(item->>'personnel_id')::uuid; actual:=nullif(item->>'actual_element',''); att:=item->>'attendance';
  if pid is null or pid=any(seen) or att not in ('Present','Late','Partial','Absent','Excused','LOA') or actual is null or not(actual=any(days)) then raise exception 'Invalid or duplicate attendance row'; end if;
  seen:=array_append(seen,pid);
  select * into existing from public.sob_attendance where operation_id=p_operation_id and personnel_id=pid for update;
  if existing.personnel_id is null then raise exception 'Attendance roster entry missing'; end if;
  if not command and (not(actual=any(scoped)) or not (coalesce(existing.actual_element_id=any(scoped),false) or (coalesce(existing.original_element_id=any(scoped),false) and coalesce(existing.original_element_id=any(days),false)) or (existing.actual_element_id is null and not existing.scheduled and coalesce(op.scheduled_company_id=any(scoped),false))) or (existing.attendance<>'Pending' and not coalesce(existing.actual_element_id=any(scoped),false))) then raise exception 'Attendance outside your scope'; end if;
  update public.sob_attendance set actual_element_id=actual,attendance=att,submitted_at=clock_timestamp(),submitted_by=actor where operation_id=p_operation_id and personnel_id=pid;
  n:=n+1;
 end loop;
 if n>0 then
  update public.sob_operations set state='Submitted' where id=p_operation_id;
  insert into public.sob_audit_log(actor_account_id,action,target_type,target_id) values(actor,'attendance.bulk','operation',p_operation_id::text);
 end if;
 return jsonb_build_object('saved',true,'count',n);
end $function$;

CREATE OR REPLACE FUNCTION sob_private.role_portal(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
    DECLARE
      v_ctx jsonb;
      v_actor uuid;
      v_self uuid;
      v_admin boolean;
      v_scope text[];
      v_roots text[];
      v_brigade boolean;
      v_att_scope text[];
      v_person uuid;
      v_target uuid;
      v_grant uuid;
      v_role text;
      v_root text;
      v_slot text;
      v_element text;
      v_rank text;
      v_status text;
      v_manage boolean;
      v_private boolean;
      v_old public.sob_personnel%ROWTYPE;
      v_new public.sob_personnel%ROWTYPE;
      v_day date := (now() AT TIME ZONE 'America/New_York')::date;
    BEGIN
      IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
      v_ctx := sob_private.get_access_context();
      IF coalesce(v_ctx->>'state','') NOT IN ('Administrator','Member') THEN
        RAISE EXCEPTION 'Current member access required' USING ERRCODE='42501';
      END IF;
      v_actor := (SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
      v_self := (SELECT personnel_id FROM public.sob_discord_accounts WHERE id=v_actor);
      v_admin := v_ctx->>'state'='Administrator' AND EXISTS (
        SELECT 1 FROM public.sob_account_roles WHERE account_id=v_actor AND role_id='administrator' AND scope_element_id IS NULL AND revoked_at IS NULL
      );
      IF NOT v_admin AND NOT EXISTS (SELECT 1 FROM public.sob_personnel WHERE id=v_self AND status NOT IN ('Discharged','Retired')) THEN
        RAISE EXCEPTION 'Current member access required' USING ERRCODE='42501';
      END IF;
      v_roots := ARRAY(SELECT r.scope_element_id FROM public.sob_account_roles r
        JOIN public.sob_elements e ON e.id=r.scope_element_id
        WHERE r.account_id=v_actor AND r.role_id='leadership' AND r.revoked_at IS NULL AND e.active);
      v_scope := ARRAY(WITH RECURSIVE tree(id) AS (
        SELECT e.id FROM public.sob_elements e WHERE e.id=ANY(v_roots)
        UNION
        SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
      ) SELECT id FROM tree);
      v_brigade := EXISTS (SELECT 1 FROM public.sob_elements WHERE id=ANY(v_roots) AND kind='brigade');

      IF p_action='snapshot' THEN
        v_att_scope:=sob_private.attendance_scope_elements(v_actor);
        RETURN jsonb_build_object(
          'access',jsonb_build_object('administrator',v_admin,'self',v_self,'leadership',cardinality(v_roots)>0,'scope_roots',to_jsonb(v_roots),'scope_elements',to_jsonb(v_scope),'brigade',v_brigade,
            'attendance_leadership',v_admin OR cardinality(v_att_scope)>0,'attendance_scope_elements',to_jsonb(v_att_scope),
            's_shop_lead',EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=v_actor AND role_id='s_shop_lead' AND scope_element_id IS NULL AND revoked_at IS NULL),
            'trainer',v_admin OR EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=v_actor AND role_id='trainer' AND scope_element_id IS NULL AND revoked_at IS NULL),
            'recruiter',v_admin OR EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=v_actor AND role_id='recruiter' AND scope_element_id IS NULL AND revoked_at IS NULL)),
          'elements',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb) FROM (SELECT id,parent_id,name,kind,callsign,operation_weekday,operation_time,operation_timezone FROM public.sob_elements WHERE active)e),
          'billet_slots',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.element_id,s.title,s.seat_number),'[]'::jsonb) FROM (SELECT id,element_id,title,seat_number FROM public.sob_billet_slots WHERE active)s),
          'personnel',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY lower(p.name),p.personnel_number),'[]'::jsonb) FROM (
            SELECT p.id,p.personnel_number,p.commando_number,p.name,r.name AS rank,p.status,p.joined_on,p.specialization,p.billet_slot_id, (SELECT count(DISTINCT a.operation_id) FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id WHERE a.personnel_id=p.id AND NOT o.cancelled AND a.attendance IN ('Present','Late','Partial')) AS operation_count,
              (v_admin OR (p.status NOT IN ('Discharged','Retired','Reserve') AND (v_brigade OR s.element_id=ANY(v_scope)))) AS can_manage
            FROM public.sob_personnel p JOIN public.sob_ranks r ON r.id=p.rank_id LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
            WHERE v_admin OR p.status NOT IN ('Discharged','Retired')
          )p),
          'shops',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]'::jsonb) FROM public.sob_shops s),
          'teams',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY name),'[]'::jsonb) FROM public.sob_shop_teams t),
          'shop_members',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',m.personnel_id,'shop_id',m.shop_id,'team_id',m.team_id)),'[]'::jsonb)
            FROM public.sob_shop_memberships m JOIN public.sob_personnel p ON p.id=m.personnel_id WHERE p.status NOT IN ('Discharged','Retired')),
          'scores',(SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) FROM (
            SELECT p.id,p.name,p.personnel_number,sum(o.enemy_eliminations) AS enemy_eliminations,sum(o.vehicle_kills) AS vehicle_kills,sum(o.medical_revives) AS medical_revives
            FROM public.sob_operation_scores o JOIN public.sob_personnel p ON p.id=o.personnel_id GROUP BY p.id,p.name,p.personnel_number
          )s),
          'read_at',now());
      END IF;

      IF p_action IN ('roles','grant','revoke') THEN
        IF NOT v_admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
        IF p_action='roles' THEN
          RETURN jsonb_build_object(
            'linked',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',p.id,'name',p.name,'number',p.personnel_number) ORDER BY p.name),'[]'::jsonb)
              FROM public.sob_discord_accounts a JOIN public.sob_personnel p ON p.id=a.personnel_id WHERE a.auth_user_id IS NOT NULL AND p.status NOT IN ('Discharged','Retired')),
            'grants',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'personnel_id',p.id,'name',p.name,'role_id',r.role_id,'scope_element_id',r.scope_element_id) ORDER BY p.name,r.role_id),'[]'::jsonb)
              FROM public.sob_account_roles r JOIN public.sob_discord_accounts a ON a.id=r.account_id LEFT JOIN public.sob_personnel p ON p.id=a.personnel_id
              WHERE r.revoked_at IS NULL AND r.role_id IN ('leadership','trainer','recruiter','administrator','s_shop_lead')));
        ELSIF p_action='grant' THEN
          v_person := (p_data->>'personnel_id')::uuid;
          v_role := p_data->>'role_id';
          v_root := nullif(p_data->>'scope_element_id','');
          IF v_role IS NULL OR v_role NOT IN ('leadership','trainer','recruiter','administrator','s_shop_lead') THEN RAISE EXCEPTION 'Invalid role'; END IF;
          IF v_role='leadership' THEN
            IF v_root IS NULL OR NOT EXISTS(SELECT 1 FROM public.sob_elements WHERE id=v_root AND active) THEN RAISE EXCEPTION 'Choose a leadership scope'; END IF;
          ELSIF v_root IS NOT NULL THEN RAISE EXCEPTION 'This role is brigade-wide'; END IF;
          PERFORM 1 FROM public.sob_personnel WHERE id=v_person FOR UPDATE;
          v_target := (SELECT a.id FROM public.sob_discord_accounts a JOIN public.sob_personnel p ON p.id=a.personnel_id WHERE p.id=v_person AND a.auth_user_id IS NOT NULL AND p.status NOT IN ('Discharged','Retired'));
          IF v_target IS NULL THEN RAISE EXCEPTION 'Choose a linked current member'; END IF;
          IF EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=v_target AND role_id=v_role AND scope_element_id IS NOT DISTINCT FROM v_root AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Role already granted'; END IF;
          v_grant := gen_random_uuid();
          INSERT INTO public.sob_account_roles(id,account_id,role_id,scope_element_id,granted_by) VALUES(v_grant,v_target,v_role,v_root,v_actor);
          INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value) VALUES(v_actor,'role.granted','role_grant',v_grant::text,jsonb_build_object('account_id',v_target,'role_id',v_role,'scope_element_id',v_root));
        ELSE
          v_grant := (p_data->>'grant_id')::uuid;
          PERFORM 1 FROM public.sob_account_roles WHERE id=v_grant AND revoked_at IS NULL FOR UPDATE;
          v_target := (SELECT account_id FROM public.sob_account_roles WHERE id=v_grant AND revoked_at IS NULL AND role_id IN ('leadership','trainer','recruiter','administrator','s_shop_lead'));
          IF v_target IS NULL THEN RAISE EXCEPTION 'Grant not found'; END IF;
          IF v_target=v_actor AND EXISTS (SELECT 1 FROM public.sob_account_roles WHERE id=v_grant AND role_id='administrator') THEN RAISE EXCEPTION 'Cannot revoke your own administrator grant'; END IF;
          UPDATE public.sob_account_roles SET revoked_at=clock_timestamp() WHERE id=v_grant;
          INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id) VALUES(v_actor,'role.revoked','role_grant',v_grant::text);
        END IF;
        RETURN jsonb_build_object('saved',true);
      END IF;

      IF p_action IS NULL OR p_action NOT IN ('dossier','lead_detail','lead_edit') THEN RAISE EXCEPTION 'Unsupported portal action'; END IF;
      v_person := (p_data->>'id')::uuid;
      IF p_action='lead_edit' THEN PERFORM 1 FROM public.sob_personnel WHERE id=v_person FOR UPDATE; END IF;
      v_old := (SELECT p FROM public.sob_personnel p WHERE p.id=v_person);
      IF v_old.id IS NULL OR (NOT v_admin AND v_old.status IN ('Discharged','Retired')) THEN RAISE EXCEPTION 'Personnel record not found'; END IF;
      v_element := (SELECT element_id FROM public.sob_billet_slots WHERE id=v_old.billet_slot_id);
      v_manage := v_admin OR (v_old.status NOT IN ('Reserve','Discharged','Retired') AND (v_brigade OR coalesce(v_element=ANY(v_scope),false)));
      v_private := v_admin OR v_brigade OR coalesce(v_element=ANY(v_scope),false);
      IF p_action='dossier' THEN
        RETURN jsonb_build_object(
          'operation_count',(SELECT count(DISTINCT a.operation_id) FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id WHERE a.personnel_id=v_person AND NOT o.cancelled AND a.attendance IN ('Present','Late','Partial')),
          'training',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.name,'category',c.category,'date',t.earned_on) ORDER BY c.name),'[]'::jsonb) FROM public.sob_personnel_training t JOIN public.sob_training_catalog c ON c.id=t.training_id WHERE t.personnel_id=v_person),
          'awards',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.name,'date',a.awarded_on) ORDER BY c.name),'[]'::jsonb) FROM public.sob_personnel_awards a JOIN public.sob_award_catalog c ON c.id=a.award_id WHERE a.personnel_id=v_person),
          'assessments',CASE WHEN v_private OR v_person=v_self THEN
            (SELECT coalesce(jsonb_agg(jsonb_build_object('name',result.assessment_name_snapshot,'result',result.result,'date',result.completed_on,'notes',result.notes) ORDER BY result.completed_on DESC),'[]'::jsonb)
              FROM public.sob_assessment_results result WHERE result.personnel_id=v_person)
            ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.name,'result','Passed','date',a.earned_on) ORDER BY c.name),'[]'::jsonb)
              FROM public.sob_personnel_assessments a JOIN public.sob_assessment_catalog c ON c.id=a.assessment_id WHERE a.personnel_id=v_person) END,
          'attendance',CASE WHEN v_private OR v_person=v_self THEN
 (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.date DESC),'[]'::jsonb) FROM (SELECT o.operation_date AS date,a.attendance FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id WHERE a.personnel_id=v_person AND NOT o.cancelled AND a.submitted_at IS NOT NULL ORDER BY o.operation_date DESC LIMIT 30) z)
 ELSE '[]'::jsonb END,
 'history',CASE WHEN v_private OR v_person=v_self THEN
            (SELECT coalesce(jsonb_agg(jsonb_build_object('event',event_type,'date',effective_on,'notes',CASE WHEN v_private THEN private_notes ELSE NULL END) ORDER BY recorded_at DESC),'[]'::jsonb) FROM public.sob_service_history WHERE personnel_id=v_person)
            ELSE '[]'::jsonb END);
      END IF;
      IF NOT coalesce(v_manage,false) THEN RAISE EXCEPTION 'Personnel outside your leadership scope' USING ERRCODE='42501'; END IF;
      IF p_action='lead_detail' THEN
        RETURN jsonb_build_object('rank_id',v_old.rank_id,'status',v_old.status,'billet_slot_id',v_old.billet_slot_id,'revision',v_old.updated_at,
          'ranks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY category,sort_order),'[]'::jsonb) FROM public.sob_ranks));
      END IF;
      IF (p_data->>'revision')::timestamptz IS DISTINCT FROM v_old.updated_at THEN RAISE EXCEPTION 'Record changed; reopen it'; END IF;
      v_rank := p_data->>'rank_id';
      v_status := p_data->>'status';
      v_slot := nullif(p_data->>'billet_slot_id','');
      IF v_old.status NOT IN ('Active','LOA','Inactive') OR v_status IS NULL OR v_status NOT IN ('Active','LOA','Inactive') THEN RAISE EXCEPTION 'Use administrator lifecycle controls'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.sob_ranks WHERE id=v_rank) THEN RAISE EXCEPTION 'Invalid rank'; END IF;
      IF v_slot IS NOT NULL THEN
        PERFORM 1 FROM public.sob_billet_slots WHERE id=v_slot FOR UPDATE;
        v_element := (SELECT s.element_id FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=v_slot AND s.active AND e.active);
        IF v_element IS NULL OR (NOT v_admin AND NOT v_brigade AND NOT v_element=ANY(v_scope)) THEN RAISE EXCEPTION 'Billet outside your scope' USING ERRCODE='42501'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE billet_slot_id=v_slot AND id<>v_person) THEN RAISE EXCEPTION 'Billet occupied'; END IF;
        IF v_slot IS DISTINCT FROM v_old.billet_slot_id AND EXISTS(SELECT 1 FROM public.sob_elements WHERE id=v_element AND kind='warden')
          AND EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code='Warden' AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=v_person AND q.training_id=t.training_id))
          THEN RAISE EXCEPTION 'Warden requires all recorded qualifications'; END IF;
      END IF;
      UPDATE public.sob_personnel SET rank_id=v_rank,status=v_status,billet_slot_id=v_slot,updated_at=clock_timestamp() WHERE id=v_person;
      v_new := (SELECT p FROM public.sob_personnel p WHERE p.id=v_person);
      INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,previous_value,new_value,recorded_by)
        VALUES(v_person,'Personnel edited',v_day,to_jsonb(v_old),to_jsonb(v_new),v_actor);
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
        VALUES(v_actor,'personnel.scoped_edit','personnel',v_person::text,to_jsonb(v_old),to_jsonb(v_new));
      RETURN jsonb_build_object('saved',true);
    END;
    $function$;

CREATE OR REPLACE FUNCTION sob_private.command_portal(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  snap jsonb;
  access_info jsonb;
  actor uuid;
  admin boolean;
  brigade boolean;
  leader boolean;
  recruiter boolean;
  shop_lead boolean;
  scoped text[];
  selected text[];
  selected_root text;
  wide boolean;
  today date := (now() AT TIME ZONE 'America/New_York')::date;
  pid uuid;
  team uuid;
  shop text;
  team_name text;
  old_members jsonb;
  new_members jsonb;
  reminders uuid[] := ARRAY[]::uuid[];
  output jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  -- Reuse the same verified member and leadership jurisdiction checks as the directory.
  snap:=sob_private.role_portal('snapshot','{}'::jsonb);
  access_info:=snap->'access';
  actor:=(SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
  IF actor IS NULL THEN RAISE EXCEPTION 'Verified account required' USING ERRCODE='42501'; END IF;
  admin:=coalesce((access_info->>'administrator')::boolean,false);
  brigade:=admin OR coalesce((access_info->>'brigade')::boolean,false);
  leader:=brigade OR coalesce((access_info->>'leadership')::boolean,false);
  recruiter:=brigade OR coalesce((access_info->>'recruiter')::boolean,false);
  shop_lead:=coalesce((access_info->>'s_shop_lead')::boolean,false);
  scoped:=ARRAY(SELECT jsonb_array_elements_text(access_info->'scope_elements'));

  IF p_action IN ('create_team','rename_team','save_memberships') THEN
    IF NOT (leader OR shop_lead) THEN RAISE EXCEPTION 'S-Shop or leadership access required' USING ERRCODE='42501'; END IF;
    IF p_action IN ('create_team','rename_team') THEN
      shop:=p_data->>'shop_id';
      team_name:=btrim(p_data->>'name');
      IF team_name IS NULL OR char_length(team_name) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Enter a team name of 1–80 characters'; END IF;
      PERFORM 1 FROM public.sob_shops WHERE id=shop FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown S-Shop'; END IF;
      team:=CASE WHEN p_action='rename_team' THEN (p_data->>'team_id')::uuid ELSE gen_random_uuid() END;
      IF p_action='rename_team' AND NOT EXISTS(SELECT 1 FROM public.sob_shop_teams t WHERE t.id=team AND t.shop_id=shop) THEN RAISE EXCEPTION 'Team not found'; END IF;
      IF EXISTS(SELECT 1 FROM public.sob_shop_teams t WHERE t.shop_id=shop AND lower(t.name)=lower(team_name) AND t.id<>team) THEN RAISE EXCEPTION 'A team with that name already exists'; END IF;
      IF p_action='create_team' THEN
        INSERT INTO public.sob_shop_teams(id,shop_id,name) VALUES(team,shop,team_name);
      ELSE
        UPDATE public.sob_shop_teams SET name=team_name WHERE id=team AND shop_id=shop;
      END IF;
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value)
        VALUES(actor,'shop.'||p_action,'shop_team',team::text,jsonb_build_object('shop_id',shop,'name',team_name));
    ELSE
      pid:=(p_data->>'personnel_id')::uuid;
      PERFORM 1 FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
        WHERE p.id=pid AND p.status NOT IN ('Discharged','Retired')
        AND (admin OR shop_lead OR (p.status<>'Reserve' AND (brigade OR s.element_id=ANY(scoped)))) FOR UPDATE OF p;
      IF NOT FOUND THEN RAISE EXCEPTION 'Personnel outside your staffing scope' USING ERRCODE='42501'; END IF;
      IF jsonb_typeof(p_data->'memberships') IS DISTINCT FROM 'array' OR jsonb_typeof(p_data->'previous_memberships') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select S-Shop memberships'; END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('shop_id',m.shop_id,'team_id',m.team_id) ORDER BY m.shop_id),'[]'::jsonb)
        INTO old_members FROM public.sob_shop_memberships m WHERE m.personnel_id=pid;
      IF old_members IS DISTINCT FROM p_data->'previous_memberships' THEN RAISE EXCEPTION 'Memberships changed; reopen the editor'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid)
        WHERE x.shop_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.sob_shops s WHERE s.id=x.shop_id)
        OR (x.team_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sob_shop_teams t WHERE t.id=x.team_id AND t.shop_id=x.shop_id)))
        OR (SELECT count(*) FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid))<>(SELECT count(DISTINCT x.shop_id) FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid))
        THEN RAISE EXCEPTION 'Invalid or duplicate S-Shop/team selection'; END IF;
      DELETE FROM public.sob_shop_memberships m WHERE m.personnel_id=pid AND NOT EXISTS(
        SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid) WHERE x.shop_id=m.shop_id);
      INSERT INTO public.sob_shop_memberships(personnel_id,shop_id,team_id)
        SELECT pid,x.shop_id,x.team_id FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid)
        ON CONFLICT(personnel_id,shop_id) DO UPDATE SET team_id=excluded.team_id;
      SELECT coalesce(jsonb_agg(jsonb_build_object('shop_id',m.shop_id,'team_id',m.team_id) ORDER BY m.shop_id),'[]'::jsonb)
        INTO new_members FROM public.sob_shop_memberships m WHERE m.personnel_id=pid;
      IF old_members IS DISTINCT FROM new_members THEN
        INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
          VALUES(actor,'shop.memberships_updated','personnel',pid::text,old_members,new_members);
        INSERT INTO public.sob_notifications(recipient_account_id,title,body,target_type,target_id)
          SELECT a.id,'S-Shop assignments updated','Your department or team assignments have changed.','shops',pid::text
          FROM public.sob_discord_accounts a WHERE a.personnel_id=pid;
      END IF;
    END IF;
    RETURN jsonb_build_object('saved',true);
  END IF;

  IF p_action='set_callsign' THEN
    IF NOT leader OR NOT coalesce((p_data->>'element_id')=ANY(sob_private.callsign_editable(actor,brigade)),false) THEN RAISE EXCEPTION 'Company or brigade command scope required' USING ERRCODE='42501'; END IF;
    RETURN sob_private.update_callsign(actor,p_data);
  END IF;
  IF p_action='admin_overview' THEN
    IF NOT admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
    RETURN sob_private.admin_overview(p_data);
  END IF;
  IF p_action='dashboard' THEN
    IF NOT leader THEN RAISE EXCEPTION 'Leadership access required' USING ERRCODE='42501'; END IF;
    selected_root:=nullif(p_data->>'scope_id','');
    IF selected_root IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sob_elements e WHERE e.id=selected_root AND e.active AND (brigade OR e.id=ANY(scoped))) THEN
      RAISE EXCEPTION 'Dashboard scope is not authorized' USING ERRCODE='42501';
    END IF;
    wide:=brigade AND (selected_root IS NULL OR EXISTS(SELECT 1 FROM public.sob_elements WHERE id=selected_root AND kind='brigade'));
    selected:=CASE WHEN wide THEN ARRAY(SELECT id FROM public.sob_elements WHERE active)
      WHEN selected_root IS NULL THEN scoped
      ELSE ARRAY(WITH RECURSIVE tree(id) AS (SELECT selected_root UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active) SELECT id FROM tree WHERE brigade OR id=ANY(scoped)) END;
    WITH roster AS (
      SELECT p.id,p.name,p.personnel_number,p.status,p.billet_slot_id,s.element_id,coalesce(p.preferred_specialization,p.specialization) spec
      FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
      WHERE p.status NOT IN ('Discharged','Retired') AND (wide OR s.element_id=ANY(selected))
    ), recent AS (
      SELECT o.id,o.operation_date,
        count(*) FILTER(WHERE a.scheduled AND (wide OR a.original_element_id=ANY(selected)) AND a.submitted_at IS NOT NULL AND a.attendance IN ('Present','Late','Partial','Absent')) as required_verified,
        count(*) FILTER(WHERE a.scheduled AND (wide OR a.original_element_id=ANY(selected)) AND a.submitted_at IS NOT NULL AND a.attendance IN ('Present','Late','Partial')) as present,
        count(*) FILTER(WHERE a.attendance='Pending' OR a.submitted_at IS NULL) as pending
      FROM public.sob_operations o JOIN public.sob_attendance a ON a.operation_id=o.id
      WHERE NOT o.cancelled AND o.operation_date<=today AND (wide OR a.original_element_id=ANY(selected) OR a.actual_element_id=ANY(selected))
      GROUP BY o.id,o.operation_date ORDER BY o.operation_date DESC LIMIT 6
    ), ready AS (
      SELECT r.* FROM roster r JOIN public.sob_elements e ON e.id=r.element_id AND e.kind='squad'
      WHERE r.status='Active' AND r.spec IN ('ARC','RC','JT')
      AND NOT EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code=r.spec AND NOT EXISTS(
        SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=r.id AND q.training_id=t.training_id))
      AND EXISTS(SELECT 1 FROM public.sob_assessment_catalog c JOIN public.sob_personnel_assessments a ON a.assessment_id=c.id WHERE a.personnel_id=r.id AND c.specialization_code=r.spec AND c.kind='FTX')
      AND NOT EXISTS(SELECT 1 FROM public.sob_assessment_catalog c JOIN public.sob_personnel_assessments a ON a.assessment_id=c.id WHERE a.personnel_id=r.id AND c.specialization_code=r.spec AND c.kind<>'FTX')
    )
    SELECT jsonb_build_object(
      'callsign_elements',to_jsonb(sob_private.callsign_editable(actor,brigade)),
      'total',(SELECT count(*) FROM roster),
      'active',(SELECT count(*) FROM roster WHERE status='Active'),
      'inactive',(SELECT count(*) FROM roster WHERE status='Inactive'),
      'loa',(SELECT count(*) FROM roster WHERE status='LOA'),
      'reserves',(SELECT count(*) FROM roster WHERE status='Reserve'),
      'unbilleted',(SELECT count(*) FROM roster WHERE billet_slot_id IS NULL AND status<>'Reserve'),
      'capacity',(SELECT count(*) FROM public.sob_billet_slots WHERE active AND element_id=ANY(selected)),
      'occupied',(SELECT count(*) FROM roster r JOIN public.sob_billet_slots s ON s.id=r.billet_slot_id WHERE s.active AND s.element_id=ANY(selected)),
      'basic_total',(SELECT count(*) FROM roster WHERE status IN ('Active','LOA')),
      'basic_complete',(SELECT count(*) FROM roster r WHERE r.status IN ('Active','LOA') AND (SELECT count(*) FROM public.sob_personnel_training t WHERE t.personnel_id=r.id AND t.training_id IN ('basic-training-1','basic-training-2'))=2),
      'recent',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.operation_date DESC),'[]'::jsonb) FROM recent x),
      'pending_reports',(SELECT count(*) FROM public.sob_attendance_reports r JOIN public.sob_operations o ON o.id=r.operation_id WHERE r.state='Pending' AND NOT o.cancelled AND (wide OR r.actual_element_id=ANY(selected))),
      'exam_ready',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'number',r.personnel_number,'spec',r.spec) ORDER BY r.name),'[]'::jsonb) FROM ready r),
      'strike_count',CASE WHEN brigade THEN (SELECT count(*) FROM roster r JOIN LATERAL (SELECT c.consecutive_strikes FROM public.sob_monthly_compliance c WHERE c.personnel_id=r.id ORDER BY c.month_start DESC LIMIT 1) c ON true WHERE c.consecutive_strikes>0) ELSE NULL END
    , 'monthly_growth',sob_private.monthly_personnel_growth(today,wide,selected)) INTO output;
    RETURN output;
  END IF;

  IF p_action IN ('inbox','read_notification','read_all') THEN
    -- Refresh only currently visible reminders; deterministic IDs preserve read receipts.
    WITH upcoming AS (
      SELECT md5(actor::text||':calendar:'||e.id::text||':'||e.starts_at::text)::uuid id,
        'Upcoming: '||e.title title,to_char(e.starts_at AT TIME ZONE 'America/New_York','Mon DD, YYYY HH12:MI AM')||' ET' body,
        'calendar_reminder' target_type,e.id::text target_id,e.starts_at created_at
      FROM public.sob_calendar_events e WHERE e.visibility='Community' AND e.status='Scheduled'
        AND coalesce(e.ends_at,e.starts_at)>=now() AND e.starts_at<=now()+interval '7 days'
    ), pending_att AS (
      SELECT o.id,o.operation_date,count(*) n FROM public.sob_operations o JOIN public.sob_attendance a ON a.operation_id=o.id
      WHERE leader AND NOT o.cancelled AND o.operation_date BETWEEN today-30 AND today
        AND (a.attendance='Pending' OR a.submitted_at IS NULL) AND (brigade OR a.original_element_id=ANY(scoped) OR a.actual_element_id=ANY(scoped))
      GROUP BY o.id,o.operation_date
    ), pending_reports AS (
      SELECT o.id,o.operation_date,count(*) n FROM public.sob_operations o JOIN public.sob_attendance_reports r ON r.operation_id=o.id
      WHERE leader AND NOT o.cancelled AND r.state='Pending' AND (brigade OR r.actual_element_id=ANY(scoped))
      GROUP BY o.id,o.operation_date
    ), reminders_data AS (
      SELECT * FROM upcoming
      UNION ALL SELECT md5(actor::text||':attendance:'||p.id)::uuid,'Attendance awaiting submission',p.operation_date::text||' · '||p.n::text||' pending records','attendance_reminder',p.id::text,p.operation_date::timestamp AT TIME ZONE 'America/New_York' FROM pending_att p
      UNION ALL SELECT md5(actor::text||':reports:'||p.id)::uuid,'Attendance reports awaiting review',p.operation_date::text||' · '||p.n::text||' pending reports','attendance_reminder',p.id::text,p.operation_date::timestamp AT TIME ZONE 'America/New_York' FROM pending_reports p
      UNION ALL SELECT md5(actor::text||':application:'||a.id)::uuid,'Application awaiting review','A submitted application requires a recruitment decision.','recruitment_reminder',a.id::text,a.submitted_at FROM public.sob_applications a WHERE recruiter AND a.state='Pending' AND a.submitted_at IS NOT NULL
    ), written AS (
      INSERT INTO public.sob_notifications AS notice(id,recipient_account_id,title,body,target_type,target_id,created_at)
        SELECT id,actor,title,body,target_type,target_id,created_at FROM reminders_data
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body
        WHERE notice.recipient_account_id=actor
        RETURNING id
    ) SELECT coalesce(array_agg(id),ARRAY[]::uuid[]) INTO reminders FROM written;
    IF p_action='read_notification' THEN
      UPDATE public.sob_notifications n SET read_at=coalesce(n.read_at,now())
      WHERE n.recipient_account_id=actor AND n.id=(p_data->>'id')::uuid
      AND (n.target_type IS NULL OR n.target_type NOT IN ('calendar_reminder','attendance_reminder','recruitment_reminder') OR n.id=ANY(reminders));
    ELSIF p_action='read_all' THEN
      UPDATE public.sob_notifications n SET read_at=coalesce(n.read_at,now())
      WHERE n.recipient_account_id=actor AND n.read_at IS NULL
      AND (n.target_type IS NULL OR n.target_type NOT IN ('calendar_reminder','attendance_reminder','recruitment_reminder') OR n.id=ANY(reminders));
    END IF;
    RETURN jsonb_build_object('unread',(SELECT count(*) FROM public.sob_notifications n WHERE n.recipient_account_id=actor AND n.read_at IS NULL AND (n.target_type IS NULL OR n.target_type NOT IN ('calendar_reminder','attendance_reminder','recruitment_reminder') OR n.id=ANY(reminders))),
      'items',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY (n.read_at IS NOT NULL),n.created_at DESC),'[]'::jsonb) FROM (
        SELECT id,title,body,target_type,target_id,created_at,read_at FROM public.sob_notifications n WHERE n.recipient_account_id=actor
        AND (n.target_type IS NULL OR n.target_type NOT IN ('calendar_reminder','attendance_reminder','recruitment_reminder') OR n.id=ANY(reminders))
        ORDER BY (n.read_at IS NOT NULL),n.created_at DESC LIMIT 100)n));
  END IF;
  RAISE EXCEPTION 'Unsupported command portal action';
END;
$function$;
