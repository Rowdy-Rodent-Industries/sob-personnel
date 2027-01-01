-- Billet-derived leadership roots: use active assignments and explicit billet titles.
-- Warden HQ has authority over Warden sections only, not the whole brigade.
CREATE FUNCTION sob_private.billet_leadership_roots_for_slot(p_slot text)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT ARRAY(
   SELECT DISTINCT target.id
   FROM public.sob_billet_slots s
   JOIN public.sob_elements e ON e.id=s.element_id AND e.active
   JOIN public.sob_elements parent ON parent.id=e.parent_id AND parent.active
   JOIN public.sob_elements target ON target.active AND (
     (e.kind='headquarters' AND target.id=parent.id AND (
       (parent.kind='brigade' AND s.title IN ('Brigade Commander','Brigade XO','Brigade NCOIC','Brigade S-Shop Commander','Brigade Advisor'))
       OR (parent.kind='company' AND s.title IN ('Company CO','Company XO','Company Advisor'))
       OR (parent.kind='platoon' AND s.title IN ('Platoon CO','Platoon XO'))
     ))
     OR (e.kind='squad' AND parent.kind='platoon' AND target.id=e.id AND s.title IN ('Squad Lead','2IC'))
     OR (e.kind='warden' AND parent.kind='company' AND target.id=e.id AND s.title IN ('Section Lead','2IC','3IC'))
     OR (e.kind='warden' AND parent.kind='brigade' AND s.title IN ('Warden CO','Warden XO') AND target.kind='warden')
   )
   WHERE s.id=p_slot AND s.active
   ORDER BY target.id
 );
$$;
CREATE FUNCTION sob_private.billet_leadership_roots(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((
   SELECT sob_private.billet_leadership_roots_for_slot(p.billet_slot_id)
   FROM public.sob_discord_accounts a JOIN public.sob_personnel p ON p.id=a.personnel_id
   WHERE a.id=p_actor AND a.auth_user_id IS NOT NULL AND p.status IN ('Active','LOA')
 ),ARRAY[]::text[]);
$$;
CREATE FUNCTION sob_private.leadership_scope_roots(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT ARRAY(
   SELECT r.scope_element_id FROM public.sob_account_roles r JOIN public.sob_elements e ON e.id=r.scope_element_id
   WHERE r.account_id=p_actor AND r.role_id='leadership' AND r.revoked_at IS NULL AND e.active
   UNION SELECT unnest(sob_private.billet_leadership_roots(p_actor))
 );
$$;
CREATE FUNCTION sob_private.leadership_scope_elements(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree(id) AS (
   SELECT unnest(sob_private.leadership_scope_roots(p_actor))
   UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
 ) SELECT ARRAY(SELECT id FROM tree);
$$;
REVOKE ALL ON FUNCTION sob_private.billet_leadership_roots_for_slot(text), sob_private.billet_leadership_roots(uuid), sob_private.leadership_scope_roots(uuid), sob_private.leadership_scope_elements(uuid) FROM PUBLIC,anon,authenticated;

-- Existing attendance RPCs delegate to the same shared authorization rule.
CREATE OR REPLACE FUNCTION sob_private.attendance_scope_roots(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT sob_private.leadership_scope_roots(p_actor);
$$;
CREATE OR REPLACE FUNCTION sob_private.attendance_scope_elements(p_actor uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT sob_private.leadership_scope_elements(p_actor);
$$;
CREATE OR REPLACE FUNCTION sob_private.callsign_editable(p_actor uuid,p_wide boolean)
RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree(id) AS (
   SELECT e.id FROM public.sob_elements e WHERE e.active AND e.kind='company' AND e.id=ANY(sob_private.leadership_scope_roots(p_actor))
   UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
 )
 SELECT ARRAY(SELECT e.id FROM public.sob_elements e WHERE e.active AND e.kind IN ('platoon','squad') AND (p_wide OR e.id IN (SELECT id FROM tree)) ORDER BY e.id);
$$;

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
      v_request sob_private.reserve_requests%ROWTYPE;
      v_reason text;
      v_decision text;
      v_item jsonb;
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
      v_roots := sob_private.leadership_scope_roots(v_actor);
      v_scope := sob_private.leadership_scope_elements(v_actor);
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
            SELECT p.id,p.personnel_number,p.commando_number,p.name,coalesce(r.name,'Unknown') AS rank,p.status,p.joined_on,p.specialization,p.billet_slot_id, (SELECT count(DISTINCT a.operation_id) FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id WHERE a.personnel_id=p.id AND NOT o.cancelled AND a.attendance IN ('Present','Late','Partial')) AS operation_count,
              (v_admin OR (p.status NOT IN ('Discharged','Retired','Reserve') AND (v_brigade OR s.element_id=ANY(v_scope)))) AS can_manage
            FROM public.sob_personnel p LEFT JOIN public.sob_ranks r ON r.id=p.rank_id LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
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
          'reserve_pending_count',CASE WHEN v_admin THEN (SELECT count(*) FROM sob_private.reserve_requests WHERE state='Pending') ELSE NULL END,
          'read_at',now());
      END IF;

      IF p_action='reserve_requests' THEN
        RETURN jsonb_build_object(
          'eligible',EXISTS(SELECT 1 FROM public.sob_personnel WHERE id=v_self AND status IN ('Active','Inactive','LOA')),
          'own',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.requested_at DESC),'[]'::jsonb) FROM (
            SELECT id,reason,state,requested_at,decided_at,decision_note FROM sob_private.reserve_requests WHERE personnel_id=v_self ORDER BY requested_at DESC LIMIT 20
          ) r),
          'pending',CASE WHEN v_admin THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',p.name,'number',p.personnel_number,'reason',r.reason,'state',r.state,'requested_at',r.requested_at) ORDER BY r.requested_at),'[]'::jsonb) FROM sob_private.reserve_requests r JOIN public.sob_personnel p ON p.id=r.personnel_id WHERE r.state='Pending') ELSE '[]'::jsonb END);
      ELSIF p_action='reserve_request' THEN
        v_reason:=btrim(p_data->>'reason');
        IF v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Enter a reason of 1–2000 characters'; END IF;
        PERFORM 1 FROM public.sob_personnel WHERE id=v_self AND status IN ('Active','Inactive','LOA') FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Only current non-reservists can request reserves'; END IF;
        IF EXISTS(SELECT 1 FROM sob_private.reserve_requests WHERE personnel_id=v_self AND state='Pending') THEN RAISE EXCEPTION 'A reserve request is already pending'; END IF;
        INSERT INTO sob_private.reserve_requests(personnel_id,requested_by,reason) VALUES(v_self,v_actor,v_reason) RETURNING id INTO v_grant;
        INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id) VALUES(v_actor,'reserve.requested','reserve_request',v_grant::text);
        RETURN jsonb_build_object('saved',true);
      ELSIF p_action='reserve_decide' THEN
        IF NOT v_admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
        IF coalesce(p_data->>'approve','') NOT IN ('true','false') THEN RAISE EXCEPTION 'Choose a decision'; END IF;
        SELECT * INTO v_request FROM sob_private.reserve_requests WHERE id=(p_data->>'id')::uuid AND state='Pending' FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Request no longer pending'; END IF;
        v_decision:=CASE WHEN (p_data->>'approve')::boolean THEN 'Approved' ELSE 'Declined' END;
        v_reason:=nullif(btrim(p_data->>'notes'),'');
        IF char_length(v_reason)>2000 THEN RAISE EXCEPTION 'Notes must be 2000 characters or fewer'; END IF;
        IF v_decision='Approved' THEN
          SELECT * INTO v_old FROM public.sob_personnel WHERE id=v_request.personnel_id FOR UPDATE;
          PERFORM sob_private.manage_personnel('reserve',jsonb_build_object('id',v_old.id,'revision',v_old.updated_at,'notes',coalesce(v_reason,'Approved reserve request')));
        END IF;
        UPDATE sob_private.reserve_requests SET state=v_decision,decided_at=clock_timestamp(),decided_by=v_actor,decision_note=v_reason WHERE id=v_request.id;
        INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id) VALUES(v_actor,'reserve.'||lower(v_decision),'reserve_request',v_request.id::text);
        RETURN jsonb_build_object('saved',true);
      END IF;

      IF p_action='grant_batch' THEN
        IF NOT v_admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
        IF jsonb_typeof(p_data->'grants') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select permissions'; END IF;
        IF jsonb_array_length(p_data->'grants') NOT BETWEEN 1 AND 250 THEN RAISE EXCEPTION 'Select 1–250 permissions'; END IF;
        FOR v_item IN SELECT value FROM jsonb_array_elements(p_data->'grants') LOOP
          PERFORM sob_private.role_portal('grant',jsonb_build_object('personnel_id',p_data->>'personnel_id','role_id',v_item->>'role_id','scope_element_id',v_item->>'scope_element_id'));
        END LOOP;
        RETURN jsonb_build_object('saved',true);
      END IF;

      IF p_action IN ('roles','grant','revoke') THEN
        IF NOT v_admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
        IF p_action='roles' THEN
          RETURN jsonb_build_object(
            'linked',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',p.id,'name',p.name,'number',p.personnel_number) ORDER BY p.name),'[]'::jsonb)
              FROM public.sob_discord_accounts a JOIN public.sob_personnel p ON p.id=a.personnel_id WHERE a.auth_user_id IS NOT NULL AND p.status NOT IN ('Discharged','Retired')),
            'inherited',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',p.id,'name',p.name,'role_id','leadership','scope_element_id',root.id,'billet',s.title) ORDER BY p.name,root.id),'[]'::jsonb)
              FROM public.sob_discord_accounts a JOIN public.sob_personnel p ON p.id=a.personnel_id JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
              CROSS JOIN LATERAL unnest(sob_private.billet_leadership_roots(a.id)) AS root(id)),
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

CREATE OR REPLACE FUNCTION sob_private.records(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  DECLARE
    ctx jsonb;
    actor uuid;
    admin boolean;
    trainer boolean;
    scope_ids text[];
    brigade boolean;
    allowed uuid[];
    ids uuid[];
    pid uuid;
    rid uuid;
    cid text;
    v_result text;
    v_notes text;
    dt date;
    today date := (now() AT TIME ZONE 'America/New_York')::date;
    spec text;
    v_kind text;
    cn text;
    element text;
    old_result uuid;
    award_ids text[];
    previous_value jsonb;
    person public.sob_personnel%ROWTYPE;
    mode text := p_data->>'mode';
  BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    ctx:=sob_private.get_access_context();
    IF coalesce(ctx->>'state','') NOT IN ('Member','Administrator') THEN RAISE EXCEPTION 'Current member access required'; END IF;
    actor:=(SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
    IF actor IS NULL THEN RAISE EXCEPTION 'Verified account required'; END IF;
    admin:=ctx->>'state'='Administrator' AND EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='administrator' AND scope_element_id IS NULL AND revoked_at IS NULL);
    trainer:=admin OR EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='trainer' AND scope_element_id IS NULL AND revoked_at IS NULL);
    scope_ids:=sob_private.leadership_scope_elements(actor);
    brigade:=admin OR EXISTS(SELECT 1 FROM public.sob_elements WHERE id=ANY(scope_ids) AND kind='brigade');

    IF p_action='progress' THEN
      pid:=(p_data->>'id')::uuid;
      person:=(SELECT p FROM public.sob_personnel p WHERE p.id=pid);
      IF person.id IS NULL OR (NOT admin AND person.status IN ('Retired','Discharged')) THEN RAISE EXCEPTION 'Record unavailable'; END IF;
      spec:=coalesce(person.preferred_specialization,person.specialization);
      element:=(SELECT e.kind FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=person.billet_slot_id);
      RETURN jsonb_build_object('spec',spec,'billeted',CASE WHEN spec='Warden' THEN coalesce(element='warden',false) ELSE sob_private.specialization_billet_eligible(person.billet_slot_id) END,
        'requirements',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.name,'category',c.category,'passed',EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=pid AND q.training_id=t.training_id)) ORDER BY c.category,c.name),'[]'::jsonb)
          FROM public.sob_specialization_training t JOIN public.sob_training_catalog c ON c.id=t.training_id WHERE t.specialization_code=spec),
        'assessments',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.name,'kind',c.kind,'passed',EXISTS(SELECT 1 FROM public.sob_personnel_assessments q WHERE q.personnel_id=pid AND q.assessment_id=c.id)) ORDER BY CASE c.kind WHEN 'FTX' THEN 0 ELSE 1 END),'[]'::jsonb) FROM public.sob_assessment_catalog c WHERE c.specialization_code=spec),
        'service_stars',(SELECT coalesce(jsonb_agg(c.name ORDER BY c.service_months),'[]'::jsonb) FROM public.sob_award_catalog c WHERE c.active AND c.service_months IS NOT NULL AND person.joined_on+make_interval(months=>c.service_months::integer)<=coalesce(person.archived_at::date,today)));
    END IF;
    IF mode IS NULL OR mode NOT IN ('training','assessment','awards') THEN RAISE EXCEPTION 'Invalid records module'; END IF;
    IF mode='training' AND NOT trainer THEN RAISE EXCEPTION 'Trainer access required' USING ERRCODE='42501'; END IF;
    IF mode<>'training' AND NOT brigade AND cardinality(scope_ids)=0 THEN RAISE EXCEPTION 'Leadership access required' USING ERRCODE='42501'; END IF;
    allowed:=ARRAY(SELECT p.id FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
      WHERE p.status NOT IN ('Discharged','Retired') AND (admin OR mode='training' OR brigade OR s.element_id=ANY(scope_ids)));
    IF p_action='list' THEN
      RETURN jsonb_build_object('allowed',to_jsonb(allowed),
        'catalog',CASE mode
          WHEN 'training' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'category',category) ORDER BY category,name),'[]'::jsonb) FROM public.sob_training_catalog WHERE active)
          WHEN 'assessment' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'category',kind) ORDER BY kind,name),'[]'::jsonb) FROM public.sob_assessment_catalog)
          ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'category',category,'service_months',service_months) ORDER BY category,name),'[]'::jsonb) FROM public.sob_award_catalog WHERE active) END,
        'earned',CASE mode
          WHEN 'training' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',personnel_id,'id',training_id,'date',earned_on)),'[]'::jsonb) FROM public.sob_personnel_training WHERE personnel_id=ANY(allowed))
          WHEN 'assessment' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',personnel_id,'id',assessment_id,'date',earned_on)),'[]'::jsonb) FROM public.sob_personnel_assessments WHERE personnel_id=ANY(allowed))
          ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',personnel_id,'id',award_id,'date',awarded_on)),'[]'::jsonb) FROM public.sob_personnel_awards WHERE personnel_id=ANY(allowed)) END,
        'service_stars',CASE WHEN mode='awards' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',p.id,'name',c.name)),'[]'::jsonb) FROM public.sob_personnel p CROSS JOIN public.sob_award_catalog c WHERE p.id=ANY(allowed) AND c.active AND c.service_months IS NOT NULL AND p.joined_on+make_interval(months=>c.service_months::integer)<=today) ELSE '[]'::jsonb END,
        'history',CASE mode
          WHEN 'training' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'personnel_id',personnel_id,'catalog_id',training_id,'name',training_name_snapshot,'result',r.result,'date',completed_on,'notes',r.notes) ORDER BY completed_on DESC,recorded_at DESC),'[]'::jsonb) FROM public.sob_training_results r WHERE personnel_id=ANY(allowed))
          WHEN 'assessment' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'personnel_id',personnel_id,'catalog_id',assessment_id,'name',assessment_name_snapshot,'result',r.result,'date',completed_on,'notes',r.notes) ORDER BY completed_on DESC,recorded_at DESC),'[]'::jsonb) FROM public.sob_assessment_results r WHERE personnel_id=ANY(allowed))
          ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'personnel_id',personnel_id,'catalog_id',award_id,'name',award_name_snapshot,'result',action,'date',effective_on,'notes',citation) ORDER BY effective_on DESC,recorded_at DESC),'[]'::jsonb) FROM public.sob_award_activity WHERE personnel_id=ANY(allowed)) END);
    END IF;
    v_notes:=nullif(btrim(p_data->>'notes'),'');
    IF char_length(v_notes)>2000 THEN RAISE EXCEPTION 'Notes limited to 2000 characters'; END IF;
    IF p_action='awards_save' AND mode='awards' THEN
      pid:=(p_data->>'id')::uuid;
      IF NOT coalesce(pid=ANY(allowed),false) THEN RAISE EXCEPTION 'Personnel outside scope'; END IF;
      PERFORM 1 FROM public.sob_personnel WHERE id=pid FOR UPDATE;
      IF NOT EXISTS(SELECT 1 FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id WHERE p.id=pid AND p.status NOT IN ('Discharged','Retired') AND (brigade OR s.element_id=ANY(scope_ids))) THEN RAISE EXCEPTION 'Personnel outside scope'; END IF;
      IF jsonb_typeof(p_data->'awards') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select award checkboxes'; END IF;
      IF jsonb_typeof(p_data->'previous_awards') IS DISTINCT FROM 'array' OR
        ARRAY(SELECT q.award_id FROM public.sob_personnel_awards q JOIN public.sob_award_catalog c ON c.id=q.award_id WHERE q.personnel_id=pid AND c.active AND c.service_months IS NULL ORDER BY q.award_id)
        IS DISTINCT FROM ARRAY(SELECT DISTINCT value FROM jsonb_array_elements_text(p_data->'previous_awards') ORDER BY value)
      THEN RAISE EXCEPTION 'Awards changed; refresh before saving'; END IF;
      award_ids:=ARRAY(SELECT DISTINCT value FROM jsonb_array_elements_text(p_data->'awards'));
      IF EXISTS(SELECT 1 FROM unnest(award_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.sob_award_catalog c WHERE c.id=x AND c.active AND c.service_months IS NULL)) THEN RAISE EXCEPTION 'Invalid manual award'; END IF;
      FOR cid IN SELECT c.id FROM public.sob_award_catalog c WHERE c.active AND c.service_months IS NULL LOOP
        IF cid=ANY(award_ids) AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_awards q WHERE q.personnel_id=pid AND q.award_id=cid) THEN
          INSERT INTO public.sob_personnel_awards(personnel_id,award_id,awarded_on) VALUES(pid,cid,today);
          INSERT INTO public.sob_award_activity(personnel_id,award_id,award_name_snapshot,action,effective_on,citation,recorded_by) SELECT pid,id,name,'Issued',today,v_notes,actor FROM public.sob_award_catalog WHERE id=cid;
        ELSIF NOT cid=ANY(award_ids) AND EXISTS(SELECT 1 FROM public.sob_personnel_awards q WHERE q.personnel_id=pid AND q.award_id=cid) THEN
          DELETE FROM public.sob_personnel_awards WHERE personnel_id=pid AND award_id=cid;
          INSERT INTO public.sob_award_activity(personnel_id,award_id,award_name_snapshot,action,effective_on,citation,recorded_by) SELECT pid,id,name,'Removed',today,v_notes,actor FROM public.sob_award_catalog WHERE id=cid;
        END IF;
      END LOOP;
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value) VALUES(actor,'awards.updated','personnel',pid::text,jsonb_build_object('awards',award_ids));
      RETURN jsonb_build_object('saved',true);
    END IF;

    IF p_action IS NULL OR p_action NOT IN ('record','correct') OR mode='awards' THEN RAISE EXCEPTION 'Invalid record action'; END IF;
    cid:=p_data->>'catalog_id'; v_result:=p_data->>'result'; dt:=(p_data->>'date')::date;
    IF v_result IS NULL OR v_result NOT IN ('Passed','Failed','Incomplete') OR dt IS NULL OR dt>today THEN RAISE EXCEPTION 'Select a valid result and date'; END IF;
    IF mode='training' AND NOT EXISTS(SELECT 1 FROM public.sob_training_catalog WHERE id=cid AND (active OR p_action='correct')) THEN RAISE EXCEPTION 'Invalid training'; END IF;
    IF mode='assessment' THEN
      spec:=(SELECT specialization_code FROM public.sob_assessment_catalog WHERE id=cid);
      v_kind:=(SELECT a.kind FROM public.sob_assessment_catalog a WHERE a.id=cid);
      IF spec IS NULL THEN RAISE EXCEPTION 'Invalid FTX or exam'; END IF;
    END IF;
    IF p_action='correct' THEN
      rid:=(p_data->>'result_id')::uuid;
      IF mode='training' THEN
        pid:=(SELECT personnel_id FROM public.sob_training_results WHERE id=rid AND training_id=cid);
      ELSE pid:=(SELECT personnel_id FROM public.sob_assessment_results WHERE id=rid AND assessment_id=cid); END IF;
      ids:=ARRAY[pid];
    ELSE
      IF jsonb_typeof(p_data->'personnel_ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select personnel'; END IF;
      ids:=ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_data->'personnel_ids'));
    END IF;
    IF cardinality(ids) NOT BETWEEN 1 AND 100 OR EXISTS(SELECT 1 FROM unnest(ids) x WHERE NOT coalesce(x=ANY(allowed),false)) THEN RAISE EXCEPTION 'Select up to 100 authorized personnel'; END IF;
    IF p_data ? 'commando_numbers' THEN
      IF mode<>'assessment' OR cid<>'commando-exam' OR v_result<>'Passed' OR jsonb_typeof(p_data->'commando_numbers') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Commando numbers require a passed Commando Exam'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_each_text(p_data->'commando_numbers') x WHERE x.key::uuid<>ALL(ids) OR x.value !~ '^[0-9]{2,3}$') THEN RAISE EXCEPTION 'Enter two- or three-digit Commando numbers for selected personnel'; END IF;
    END IF;
    FOREACH pid IN ARRAY ids LOOP
      PERFORM 1 FROM public.sob_personnel WHERE id=pid FOR UPDATE;
      person:=(SELECT p FROM public.sob_personnel p WHERE p.id=pid);
      element:=(SELECT s.element_id FROM public.sob_billet_slots s WHERE s.id=person.billet_slot_id);
      IF person.status IN ('Discharged','Retired') OR (mode<>'training' AND NOT brigade AND NOT coalesce(element=ANY(scope_ids),false)) THEN RAISE EXCEPTION 'Personnel outside scope'; END IF;
      IF dt<person.joined_on THEN RAISE EXCEPTION 'Result cannot predate enlistment'; END IF;
      IF mode='training' AND v_result='Passed' AND cid NOT IN ('basic-training-1','basic-training-2')
        AND EXISTS(SELECT 1 FROM public.sob_specialization_training WHERE training_id=cid)
        AND EXISTS(SELECT 1 FROM public.sob_training_catalog c WHERE c.id IN ('basic-training-1','basic-training-2') AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=pid AND q.training_id=c.id AND q.earned_on<=dt))
        THEN RAISE EXCEPTION 'Complete Basic Training 1 and 2 before required specialization training'; END IF;
      IF mode='assessment' AND v_result='Passed' THEN
        IF NOT sob_private.specialization_billet_eligible(person.billet_slot_id) THEN RAISE EXCEPTION 'Passed FTX and exams require a squad or brigade, company, or platoon staff billet'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code=spec AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=pid AND q.training_id=t.training_id AND q.earned_on<=dt)) THEN RAISE EXCEPTION 'Required BCT, core and specialization training must be passed first'; END IF;
        IF v_kind='Exam' AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_assessments q JOIN public.sob_assessment_catalog a ON a.id=q.assessment_id WHERE q.personnel_id=pid AND a.specialization_code=spec AND a.kind='FTX' AND q.earned_on<=dt) THEN RAISE EXCEPTION 'Matching FTX must be passed before the exam'; END IF;
      END IF;
      previous_value:=NULL;
      IF p_action='record' THEN rid:=gen_random_uuid(); END IF;
      IF mode='training' THEN
        IF p_action='record' THEN
          INSERT INTO public.sob_training_results(id,personnel_id,training_id,training_name_snapshot,result,completed_on,notes,recorded_by) SELECT rid,pid,id,name,v_result,dt,v_notes,actor FROM public.sob_training_catalog WHERE id=cid;
        ELSE
          previous_value:=(SELECT to_jsonb(r) FROM public.sob_training_results r WHERE r.id=rid);
          UPDATE public.sob_training_results r SET result=v_result,completed_on=dt,notes=v_notes WHERE r.id=rid AND r.personnel_id=pid;
        END IF;
        DELETE FROM public.sob_personnel_training WHERE personnel_id=pid AND training_id=cid;
        INSERT INTO public.sob_personnel_training(personnel_id,training_id,earned_on,result_id)
          SELECT pid,cid,r.completed_on,r.id FROM public.sob_training_results r WHERE r.personnel_id=pid AND r.training_id=cid AND r.result='Passed' ORDER BY r.completed_on,r.recorded_at LIMIT 1;
      ELSE
        IF p_action='record' THEN
          INSERT INTO public.sob_assessment_results(id,personnel_id,assessment_id,assessment_name_snapshot,result,completed_on,element_id_at_record,notes,recorded_by) SELECT rid,pid,id,name,v_result,dt,element,v_notes,actor FROM public.sob_assessment_catalog WHERE id=cid;
        ELSE
          previous_value:=(SELECT to_jsonb(r) FROM public.sob_assessment_results r WHERE r.id=rid);
          UPDATE public.sob_assessment_results r SET result=v_result,completed_on=dt,notes=v_notes WHERE r.id=rid AND r.personnel_id=pid;
        END IF;
        DELETE FROM public.sob_personnel_assessments WHERE personnel_id=pid AND assessment_id=cid;
        INSERT INTO public.sob_personnel_assessments(personnel_id,assessment_id,earned_on,result_id)
          SELECT pid,cid,r.completed_on,r.id FROM public.sob_assessment_results r WHERE r.personnel_id=pid AND r.assessment_id=cid AND r.result='Passed' ORDER BY r.completed_on,r.recorded_at LIMIT 1;
        IF v_kind='Exam' AND v_result='Passed' THEN UPDATE public.sob_personnel SET specialization=spec,updated_at=clock_timestamp() WHERE id=pid; END IF;
        IF cid='commando-exam' AND v_result='Passed' THEN
          cn:=p_data->'commando_numbers'->>pid::text;
          IF cn IS NULL AND person.commando_number IS NULL THEN RAISE EXCEPTION 'Enter a Commando number for each newly qualified member'; END IF;
          IF cn IS NOT NULL AND cn IS DISTINCT FROM person.commando_number THEN
            IF person.commando_number IS NOT NULL AND NOT admin THEN RAISE EXCEPTION 'Administrator must correct an existing Commando number'; END IF;
            UPDATE public.sob_personnel SET commando_number=cn,updated_at=clock_timestamp() WHERE id=pid;
            INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value) VALUES(actor,'personnel.commando_number','personnel',pid::text,jsonb_build_object('commando_number',person.commando_number),jsonb_build_object('commando_number',cn));
          END IF;
        END IF;
      END IF;
      IF p_action='correct' AND mode='training' AND EXISTS(SELECT 1 FROM public.sob_elements e WHERE e.id=element AND e.kind='warden')
        AND EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code='Warden' AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=pid AND q.training_id=t.training_id))
        THEN RAISE EXCEPTION 'Release the Warden billet before invalidating a required qualification'; END IF;
      IF p_action='correct' AND EXISTS (
        SELECT 1 FROM public.sob_personnel_assessments q JOIN public.sob_assessment_catalog a ON a.id=q.assessment_id
        WHERE q.personnel_id=pid AND (EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code=a.specialization_code AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training k WHERE k.personnel_id=pid AND k.training_id=t.training_id AND k.earned_on<=q.earned_on))
          OR (a.kind='Exam' AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_assessments f JOIN public.sob_assessment_catalog fc ON fc.id=f.assessment_id WHERE f.personnel_id=pid AND fc.specialization_code=a.specialization_code AND fc.kind='FTX' AND f.earned_on<=q.earned_on)))
      ) THEN RAISE EXCEPTION 'Correction would invalidate a recorded downstream pass; correct that exam or FTX first'; END IF;
      IF mode='training' AND EXISTS(SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code='Warden' AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=pid AND q.training_id=t.training_id)) THEN
        UPDATE public.sob_personnel SET specialization=NULL,updated_at=clock_timestamp() WHERE id=pid AND specialization='Warden';
      END IF;
      IF mode='assessment' AND v_kind='Exam' AND v_result<>'Passed' THEN
        UPDATE public.sob_personnel SET specialization=NULL,updated_at=clock_timestamp()
        WHERE id=pid AND specialization=spec AND NOT EXISTS(SELECT 1 FROM public.sob_personnel_assessments q JOIN public.sob_assessment_catalog a ON a.id=q.assessment_id WHERE q.personnel_id=pid AND a.specialization_code=spec AND a.kind='Exam');
      END IF;
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
        VALUES(actor,mode||'.'||p_action,mode||'_result',rid::text,previous_value,jsonb_build_object('personnel_id',pid,'catalog_id',cid,'result',v_result,'date',dt,'notes',v_notes));
    END LOOP;
    RETURN jsonb_build_object('saved',true);
  END;
  $function$;

CREATE OR REPLACE FUNCTION sob_private.discord_bot(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 uid uuid; actor uuid; ctx jsonb; admin boolean; trainer boolean; brigade boolean; scope_ids text[];
 cmd text:=p_data->>'command'; field_name text:=p_data->>'field'; q text:=lower(left(coalesce(p_data->>'query',''),100));
 target uuid; person public.sob_personnel%ROWTYPE; cid text:=p_data->>'catalog'; mode text;
 result text:=coalesce(p_data->>'result','Passed'); dt date; payload jsonb; detail jsonb; current_awards text[];
 rankscope text; rankid text; slotid text; iid text:=p_data->>'interaction_id'; saved jsonb; lease_id uuid; 
BEGIN
 -- Worker actions are accessible only through the server role. Claim/ack with
 -- a short lease so a crash cannot lose undelivered messages.
 IF p_action='claim' THEN
   lease_id:=gen_random_uuid();
   WITH selected AS (
     SELECT id FROM sob_private.discord_outbox WHERE delivered_at IS NULL AND available_at<=now()
       AND (leased_until IS NULL OR leased_until<now()) ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED
   ), claimed AS (
     UPDATE sob_private.discord_outbox o SET lease=lease_id,leased_until=now()+interval '2 minutes',attempts=attempts+1
     FROM selected s WHERE o.id=s.id RETURNING o.id,o.title,o.body,o.created_at
   ) SELECT jsonb_build_object('lease',lease_id,'items',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'body',body,'created_at',created_at) ORDER BY id),'[]'::jsonb)) INTO saved FROM claimed;
   RETURN saved;
 ELSIF p_action IN ('ack','retry') THEN
   UPDATE sob_private.discord_outbox SET delivered_at=CASE WHEN p_action='ack' THEN now() ELSE NULL END,
     available_at=CASE WHEN p_action='retry' THEN now()+make_interval(secs=>least(3600,30*greatest(attempts,1))) ELSE available_at END,
     lease=NULL,leased_until=NULL
     WHERE id=(p_data->>'id')::bigint AND lease=(p_data->>'lease')::uuid AND delivered_at IS NULL;
   RETURN jsonb_build_object('saved',FOUND);
 END IF;

 IF p_action NOT IN ('choices','execute') OR cmd NOT IN ('reserves','training','ftx','exam','promote','billet','award') THEN RAISE EXCEPTION 'Unsupported Discord command'; END IF;
 -- A verified Discord identity must already be linked to the website. This
 -- mapping is never supplied by a command option.
 SELECT a.auth_user_id,a.id INTO uid,actor FROM public.sob_discord_accounts a
 JOIN auth.identities i ON i.user_id=a.auth_user_id AND i.provider='discord' AND i.provider_id=a.discord_user_id
 WHERE a.discord_user_id=p_data->>'discord_id' AND a.auth_user_id IS NOT NULL;
 IF uid IS NULL THEN RAISE EXCEPTION 'Sign in and link your Discord account in the personnel portal first' USING ERRCODE='42501'; END IF;
 PERFORM set_config('request.jwt.claim.sub',uid::text,true);
 ctx:=sob_private.get_access_context();
 IF ctx->>'state' NOT IN ('Member','Administrator') THEN RAISE EXCEPTION 'Current member access required' USING ERRCODE='42501'; END IF;
 admin:=ctx->>'state'='Administrator';
 trainer:=admin OR EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='trainer' AND scope_element_id IS NULL AND revoked_at IS NULL);
 scope_ids:=sob_private.leadership_scope_elements(actor);
 brigade:=admin OR EXISTS(SELECT 1 FROM public.sob_elements WHERE id=ANY(scope_ids) AND kind='brigade');
 IF cmd='training' AND NOT trainer THEN RAISE EXCEPTION 'Trainer access required' USING ERRCODE='42501'; END IF;
 IF cmd IN ('ftx','exam','promote','billet','award') AND NOT brigade AND cardinality(scope_ids)=0 THEN RAISE EXCEPTION 'Leadership access required' USING ERRCODE='42501'; END IF;

 IF p_action='choices' THEN
   IF field_name='member' AND cmd<>'reserves' THEN
     RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('name',name,'value',value)),'[]'::jsonb) FROM (
       SELECT p.name||' · '||p.personnel_number name,p.personnel_number value FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
       WHERE p.status NOT IN ('Discharged','Retired') AND (cmd NOT IN ('promote','billet') OR p.status IN ('Active','LOA','Inactive'))
         AND (cmd='training' OR brigade OR s.element_id=ANY(scope_ids))
         AND strpos(lower(p.name||' '||p.personnel_number||' '||coalesce(p.commando_number,'')),q)>0 ORDER BY p.name LIMIT 25
     ) x);
   ELSIF field_name='catalog' AND cmd='training' THEN
     RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT name,id value FROM public.sob_training_catalog WHERE active AND strpos(lower(name||' '||id),q)>0 ORDER BY name LIMIT 25)x);
   ELSIF field_name='catalog' AND cmd IN ('ftx','exam') THEN
     RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT name,id value FROM public.sob_assessment_catalog WHERE kind=CASE cmd WHEN 'ftx' THEN 'FTX' ELSE 'Exam' END AND strpos(lower(name||' '||id),q)>0 ORDER BY name LIMIT 25)x);
   ELSIF field_name='catalog' AND cmd='award' THEN
     RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT name,id value FROM public.sob_award_catalog WHERE active AND service_months IS NULL AND strpos(lower(name||' '||id),q)>0 ORDER BY name LIMIT 25)x);
   ELSIF field_name='rank' AND cmd='promote' THEN
     RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT name,id value FROM public.sob_ranks WHERE strpos(lower(name||' '||id),q)>0 ORDER BY sort_order,name LIMIT 25)x);
   ELSIF field_name='slot' AND cmd='billet' THEN
     RETURN (WITH RECURSIVE paths(id,label) AS (
       SELECT id,name FROM public.sob_elements WHERE parent_id IS NULL AND active UNION ALL
       SELECT e.id,p.label||' / '||e.name FROM public.sob_elements e JOIN paths p ON p.id=e.parent_id WHERE e.active
     ) SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
       SELECT * FROM (SELECT 'Unbilleted'::text name,'unbilleted'::text value WHERE strpos('unbilleted',q)>0 UNION ALL
       SELECT p.label||' · '||s.title||' #'||s.seat_number,s.id FROM public.sob_billet_slots s JOIN paths p ON p.id=s.element_id
       WHERE s.active AND (brigade OR s.element_id=ANY(scope_ids))
         AND NOT EXISTS(SELECT 1 FROM public.sob_personnel t WHERE t.billet_slot_id=s.id AND t.personnel_number IS DISTINCT FROM p_data->>'member')
         AND strpos(lower(p.label||' '||s.title||' '||s.id),q)>0) a ORDER BY name LIMIT 25
     ) x);
   END IF;
   RETURN '[]'::jsonb;
 END IF;

 IF iid IS NULL OR iid !~ '^[0-9]{17,20}$' THEN RAISE EXCEPTION 'Invalid interaction'; END IF;
 INSERT INTO sob_private.discord_interactions(interaction_id,actor_id,command) VALUES(iid,actor,cmd) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
   IF EXISTS(SELECT 1 FROM sob_private.discord_interactions WHERE interaction_id=iid AND actor_id=actor AND command=cmd) THEN RETURN jsonb_build_object('saved',true,'duplicate',true); END IF;
   RAISE EXCEPTION 'Interaction mismatch';
 END IF;
 IF cmd='reserves' THEN
   RETURN sob_private.role_portal('reserve_request',jsonb_build_object('reason',p_data->>'reason'));
 END IF;
 SELECT * INTO person FROM public.sob_personnel WHERE personnel_number=p_data->>'member' AND status NOT IN ('Discharged','Retired');
 IF person.id IS NULL THEN RAISE EXCEPTION 'Select a current member by Clone ID'; END IF;
 target:=person.id;
 IF cmd IN ('training','ftx','exam') THEN
   mode:=CASE WHEN cmd='training' THEN 'training' ELSE 'assessment' END;
   IF cmd IN ('ftx','exam') AND NOT EXISTS(SELECT 1 FROM public.sob_assessment_catalog WHERE id=cid AND kind=CASE cmd WHEN 'ftx' THEN 'FTX' ELSE 'Exam' END) THEN RAISE EXCEPTION 'Select the correct FTX or exam'; END IF;
   dt:=coalesce(nullif(p_data->>'date','')::date,(now() AT TIME ZONE 'America/New_York')::date);
   payload:=jsonb_build_object('mode',mode,'catalog_id',cid,'personnel_ids',jsonb_build_array(target),'result',result,'date',dt,'notes',p_data->>'notes');
   IF nullif(p_data->>'commando','') IS NOT NULL THEN
     IF cmd<>'exam' THEN RAISE EXCEPTION 'Commando number is only available for the Commando Exam'; END IF;
     payload:=payload||jsonb_build_object('commando_numbers',jsonb_build_object(target::text,p_data->>'commando'));
   END IF;
   RETURN sob_private.records('record',payload);
 ELSIF cmd='award' THEN
   PERFORM 1 FROM public.sob_personnel WHERE id=target FOR UPDATE;
   IF NOT EXISTS(SELECT 1 FROM public.sob_award_catalog WHERE id=cid AND active AND service_months IS NULL) THEN RAISE EXCEPTION 'Select a manual award'; END IF;
   IF NOT brigade AND NOT EXISTS(SELECT 1 FROM public.sob_personnel p JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id WHERE p.id=target AND s.element_id=ANY(scope_ids)) THEN RAISE EXCEPTION 'Personnel outside scope' USING ERRCODE='42501'; END IF;
   current_awards:=ARRAY(SELECT a.award_id FROM public.sob_personnel_awards a JOIN public.sob_award_catalog c ON c.id=a.award_id WHERE a.personnel_id=target AND c.active AND c.service_months IS NULL);
   IF cid=ANY(current_awards) THEN RAISE EXCEPTION 'This award is already recorded'; END IF;
   RETURN sob_private.records('awards_save',jsonb_build_object('mode','awards','id',target,'previous_awards',to_jsonb(current_awards),'awards',to_jsonb(array_append(current_awards,cid)),'notes',p_data->>'notes'));
 ELSE
   detail:=sob_private.role_portal('lead_detail',jsonb_build_object('id',target));
   rankid:=CASE WHEN cmd='promote' THEN p_data->>'rank' ELSE detail->>'rank_id' END;
   slotid:=CASE WHEN cmd='billet' THEN nullif(p_data->>'slot','unbilleted') ELSE detail->>'billet_slot_id' END;
   IF cmd='billet' AND nullif(p_data->>'slot','') IS NULL THEN RAISE EXCEPTION 'Select a billet or Unbilleted'; END IF;
   IF cmd='promote' AND rankid=detail->>'rank_id' THEN RAISE EXCEPTION 'Member already holds that rank'; END IF;
   IF cmd='billet' AND slotid IS NOT DISTINCT FROM detail->>'billet_slot_id' THEN RAISE EXCEPTION 'Member already holds that billet'; END IF;
   RETURN sob_private.role_portal('lead_edit',jsonb_build_object('id',target,'revision',detail->>'revision','rank_id',rankid,'status',detail->>'status','billet_slot_id',slotid));
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION sob_private.recruitment(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  DECLARE
    c jsonb;
    actor uuid;
    own_person uuid;
    admin boolean;
    recruiter boolean;
    command boolean;
    v_state text;
    request_kind text;
    app public.sob_applications%ROWTYPE;
    person public.sob_personnel%ROWTYPE;
    pid uuid;
    aid uuid;
    nm text;
    num text;
    spec text;
    company text;
    src text;
    referral text;
    old_slot text;
    day_now date := (now() AT TIME ZONE 'America/New_York')::date;
  BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Discord authentication required'; END IF;
    c := sob_private.get_access_context();
    v_state := c->>'state';
    actor := (SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
    IF actor IS NULL OR coalesce(v_state,'') NOT IN ('Applicant','Returning','Member','Administrator') THEN RAISE EXCEPTION 'Account verification required'; END IF;
    own_person := (SELECT personnel_id FROM public.sob_discord_accounts WHERE id=actor);
    admin := v_state='Administrator' AND EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='administrator' AND scope_element_id IS NULL AND revoked_at IS NULL);
    command := admin OR (v_state='Member' AND EXISTS(SELECT 1 FROM public.sob_elements e WHERE e.id=ANY(sob_private.leadership_scope_roots(actor)) AND e.kind='brigade' AND e.active));
    recruiter := command OR (v_state='Member' AND EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=actor AND role_id='recruiter' AND scope_element_id IS NULL AND revoked_at IS NULL));

    IF p_action='intake' THEN
      IF v_state NOT IN ('Applicant','Returning') THEN RAISE EXCEPTION 'Current personnel do not need to apply'; END IF;
      RETURN jsonb_build_object('state',v_state,
        'application',(SELECT jsonb_build_object('state',a.state,'kind',a.kind,'submitted_at',a.submitted_at,'reference',left(replace(a.id::text,'-',''),12)) FROM public.sob_applications a WHERE a.account_id=actor ORDER BY a.created_at DESC LIMIT 1),
        'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'weekday',operation_weekday,'time',operation_time,'timezone',operation_timezone) ORDER BY CASE operation_weekday WHEN 5 THEN 1 WHEN 6 THEN 2 WHEN 0 THEN 3 ELSE 4 END,operation_weekday),'[]'::jsonb) FROM public.sob_elements WHERE kind='company' AND active),
        'training',(SELECT coalesce(jsonb_agg(jsonb_build_object('spec',t.specialization_code,'name',k.name,'category',k.category) ORDER BY k.category,k.name),'[]'::jsonb) FROM public.sob_specialization_training t JOIN public.sob_training_catalog k ON k.id=t.training_id),
        'catalog',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',name,'category',category) ORDER BY category,name),'[]'::jsonb) FROM public.sob_training_catalog WHERE active),
        'knowledge_base',(SELECT nullif(value->>'knowledge_base_url','') FROM public.sob_settings WHERE key='recruitment_policy'));
    ELSIF p_action IN ('check','submit') THEN
      IF v_state NOT IN ('Applicant','Returning') THEN RAISE EXCEPTION 'Current members cannot apply'; END IF;
      PERFORM 1 FROM public.sob_discord_accounts WHERE id=actor FOR UPDATE;
      IF EXISTS(SELECT 1 FROM public.sob_applications WHERE account_id=actor AND state='Pending') THEN RAISE EXCEPTION 'An application is already pending'; END IF;
      request_kind := coalesce(nullif(p_data->>'kind',''),CASE WHEN v_state='Returning' THEN 'Returning' ELSE 'New' END);
      IF request_kind NOT IN ('New','Returning') OR (v_state='Returning' AND request_kind<>'Returning') THEN
        RAISE EXCEPTION 'Choose the correct application type';
      END IF;
      nm := btrim(p_data->>'name'); num := p_data->>'number';
      IF nm IS NULL OR char_length(nm) NOT BETWEEN 1 AND 40 OR num IS NULL OR num !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Enter a name and four-digit number'; END IF;
      IF request_kind='Returning' THEN
        -- Unlinked claims are deliberately not looked up here: only command
        -- can resolve a claim after independently verifying the member.
        IF own_person IS NOT NULL THEN
        person := (SELECT p FROM public.sob_personnel p WHERE p.id=own_person AND p.status IN ('Discharged','Retired'));
        IF person.id IS NULL OR lower(btrim(person.name))<>lower(nm) OR person.personnel_number<>num THEN RAISE EXCEPTION 'Details do not match your linked former dossier; contact command'; END IF;
        END IF;
      ELSE
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE lower(btrim(name))=lower(nm) AND status NOT IN ('Discharged','Retired'))
          OR EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND lower(btrim(desired_name))=lower(nm)) THEN RAISE EXCEPTION 'Name already in use or reserved'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE personnel_number=num)
          OR EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND desired_number=num) THEN RAISE EXCEPTION 'Personnel number already in use or reserved'; END IF;
      END IF;
      IF p_action='check' THEN RETURN jsonb_build_object('available',true); END IF;
      aid := gen_random_uuid();
      IF request_kind='Returning' THEN
        IF char_length(coalesce(p_data->>'details','')) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Provide a brief explanation for command'; END IF;
        INSERT INTO public.sob_applications(id,account_id,kind,wizard_step,desired_name,desired_number,returning_personnel_id,return_details,submitted_at)
          VALUES(aid,actor,'Returning',6,nm,num,own_person,jsonb_build_object('details',p_data->>'details'),clock_timestamp());
      ELSE
        company := p_data->>'company'; spec := p_data->>'spec'; src := p_data->>'source'; referral := nullif(btrim(p_data->>'referral'),'');
        IF NOT EXISTS(SELECT 1 FROM public.sob_elements WHERE id=company AND kind='company' AND active) OR spec IS NULL OR spec NOT IN ('ARC','RC','JT','Warden') THEN RAISE EXCEPTION 'Choose an operation day and specialization'; END IF;
        IF coalesce(p_data->>'age','')<>'true' OR coalesce(p_data->>'exclusive','')<>'true' OR coalesce(p_data->>'available','')<>'true'
          OR coalesce(p_data->>'progression','')<>'true' OR coalesce(p_data->>'orientation','')<>'true' OR coalesce(p_data->>'discord','')<>'true' THEN RAISE EXCEPTION 'Complete all required confirmations'; END IF;
        IF src IS NULL OR src NOT IN ('Reddit','Mod Discord','Allied Discord','Friends','Instagram','YouTube','TikTok','Steam','Other') OR (src IN ('Friends','Other') AND referral IS NULL) OR char_length(referral)>300 THEN RAISE EXCEPTION 'Complete recruitment source'; END IF;
        INSERT INTO public.sob_applications(id,account_id,kind,wizard_step,desired_name,desired_number,preferred_company_id,preferred_specialization,eligibility_confirmed,progression_acknowledged,orientation_confirmed,discord_walkthrough_confirmed,recruitment_source,referral_detail,submitted_at)
          VALUES(aid,actor,'New',6,nm,num,company,spec,true,true,true,true,src,referral,clock_timestamp());
      END IF;
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id) VALUES(actor,'application.submitted','application',aid::text);
      RETURN jsonb_build_object('saved',true,'state','Pending','reference',left(replace(aid::text,'-',''),12));
    END IF;

    IF NOT recruiter THEN RAISE EXCEPTION 'Recruiter or command access required' USING ERRCODE='42501'; END IF;
    IF p_action='config' THEN
      IF NOT admin THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
      IF coalesce(p_data->>'knowledge_base','') !~ '^https://[^[:space:]]+$' OR char_length(p_data->>'knowledge_base')>500 THEN RAISE EXCEPTION 'Enter a valid HTTPS knowledge base URL'; END IF;
      UPDATE public.sob_settings SET value=jsonb_set(value,'{knowledge_base_url}',to_jsonb(p_data->>'knowledge_base')),updated_at=clock_timestamp(),updated_by=actor WHERE key='recruitment_policy';
      RETURN jsonb_build_object('saved',true);
    END IF;
    IF p_action='queue' THEN
      RETURN jsonb_build_object('command',command,'knowledge_base',(SELECT value->>'knowledge_base_url' FROM public.sob_settings WHERE key='recruitment_policy'),'applications',
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'state',a.state,'name',a.desired_name,'number',a.desired_number,'company',e.name,'spec',a.preferred_specialization,'source',a.recruitment_source,'referral',a.referral_detail,'details',CASE WHEN a.kind<>'Returning' OR admin THEN a.return_details->>'details' END,'reference',CASE WHEN a.kind='Returning' AND admin THEN left(replace(a.id::text,'-',''),12) END,'can_decide',a.kind='New' OR admin,'submitted',a.submitted_at,'confirmed',a.eligibility_confirmed AND a.progression_acknowledged AND a.orientation_confirmed AND a.discord_walkthrough_confirmed) ORDER BY a.created_at DESC),'[]'::jsonb)
         FROM public.sob_applications a LEFT JOIN public.sob_elements e ON e.id=a.preferred_company_id WHERE a.submitted_at IS NOT NULL AND (a.kind='New' OR admin OR (a.kind='Returning' AND a.state='Pending'))));
    END IF;
    -- Resolve only an existing submitted Returning claim, not an arbitrary dossier ID.
    -- Recruiters can review pending claims; administrators retain all decisions.
    IF p_action='return_dossier' THEN
      aid := (p_data->>'id')::uuid;
      SELECT * INTO app FROM public.sob_applications a
        WHERE a.id=aid AND a.kind='Returning' AND a.submitted_at IS NOT NULL
          AND (admin OR a.state='Pending');
      IF app.id IS NULL THEN RAISE EXCEPTION 'Returning application not available' USING ERRCODE='42501'; END IF;
      SELECT p.* INTO person FROM public.sob_personnel p
        WHERE p.personnel_number=app.desired_number
          AND lower(btrim(p.name))=lower(btrim(app.desired_name))
          AND (app.returning_personnel_id IS NULL OR p.id=app.returning_personnel_id);
      IF person.id IS NULL THEN
        RETURN jsonb_build_object('matched',false);
      END IF;
      pid:=person.id;
      RETURN jsonb_build_object(
        'matched',true,
        'link_conflict',EXISTS(SELECT 1 FROM public.sob_discord_accounts a WHERE (a.id=app.account_id AND a.personnel_id IS NOT NULL AND a.personnel_id<>pid) OR (a.personnel_id=pid AND a.id<>app.account_id)),
        'name',person.name,'number',person.personnel_number,'commando_number',person.commando_number,
        'rank',coalesce((SELECT r.name FROM public.sob_ranks r WHERE r.id=person.rank_id),'Unknown'),
        'status',person.status,'joined_on',person.joined_on,'specialization',person.specialization,
        'billet',(SELECT concat_ws(' · ',e.name,s.title) FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=coalesce(person.billet_slot_id,(SELECT ap.previous_billet_id FROM public.sob_archive_periods ap WHERE ap.personnel_id=pid AND ap.ended_on IS NULL))),
        'operation_count',(SELECT count(DISTINCT a.operation_id) FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id WHERE a.personnel_id=pid AND NOT o.cancelled AND a.attendance IN ('Present','Late','Partial')),
        'training',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',k.name,'date',t.earned_on) ORDER BY k.name),'[]'::jsonb) FROM public.sob_personnel_training t JOIN public.sob_training_catalog k ON k.id=t.training_id WHERE t.personnel_id=pid),
        'awards',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',k.name,'date',t.awarded_on) ORDER BY k.name),'[]'::jsonb) FROM public.sob_personnel_awards t JOIN public.sob_award_catalog k ON k.id=t.award_id WHERE t.personnel_id=pid),
        'assessments',CASE WHEN admin THEN
          (SELECT coalesce(jsonb_agg(jsonb_build_object('name',r.assessment_name_snapshot,'result',r.result,'date',r.completed_on,'notes',r.notes) ORDER BY r.completed_on DESC),'[]'::jsonb) FROM public.sob_assessment_results r WHERE r.personnel_id=pid)
          ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('name',k.name,'result','Passed','date',t.earned_on) ORDER BY k.name),'[]'::jsonb) FROM public.sob_personnel_assessments t JOIN public.sob_assessment_catalog k ON k.id=t.assessment_id WHERE t.personnel_id=pid) END,
        'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('event',h.event_type,'date',h.effective_on,'notes',CASE WHEN admin THEN h.private_notes END) ORDER BY h.recorded_at DESC),'[]'::jsonb) FROM public.sob_service_history h WHERE h.personnel_id=pid)
      );
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('accept','deny') THEN RAISE EXCEPTION 'Unsupported recruitment action'; END IF;
    aid := (p_data->>'id')::uuid;
    PERFORM 1 FROM public.sob_applications WHERE id=aid FOR UPDATE;
    app := (SELECT a FROM public.sob_applications a WHERE a.id=aid);
    IF app.id IS NULL OR app.state<>'Pending' OR app.submitted_at IS NULL THEN RAISE EXCEPTION 'Application is not pending'; END IF;
    IF app.kind='Returning' AND NOT admin THEN RAISE EXCEPTION 'Administrator approval required' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM public.sob_discord_accounts WHERE id=app.account_id FOR UPDATE;
    IF p_action='accept' THEN
      IF app.kind='New' THEN
        IF coalesce(p_data->>'walkthrough','')<>'true' OR NOT (app.eligibility_confirmed AND app.progression_acknowledged AND app.orientation_confirmed AND app.discord_walkthrough_confirmed) THEN RAISE EXCEPTION 'Recruiter must confirm walkthrough and eligibility'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_discord_accounts WHERE id=app.account_id AND personnel_id IS NOT NULL) THEN RAISE EXCEPTION 'Account already has a dossier'; END IF;
        pid := gen_random_uuid();
        INSERT INTO public.sob_personnel(id,personnel_number,name,rank_id,status,joined_on,preferred_company_id,preferred_specialization)
          VALUES(pid,app.desired_number,app.desired_name,'recruit','Active',day_now,app.preferred_company_id,app.preferred_specialization);
        UPDATE public.sob_discord_accounts SET personnel_id=pid WHERE id=app.account_id;
        INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,new_value,recorded_by)
          VALUES(pid,'Enlistment',day_now,jsonb_build_object('rank_id','recruit','status','Active'),actor);
      ELSE
        IF coalesce(p_data->>'identity_verified','')<>'true' THEN RAISE EXCEPTION 'Command must independently verify the member and request reference'; END IF;
        pid := coalesce(app.returning_personnel_id,(SELECT p.id FROM public.sob_personnel p WHERE p.personnel_number=app.desired_number AND lower(btrim(p.name))=lower(btrim(app.desired_name))));
        SELECT * INTO person FROM public.sob_personnel p WHERE p.id=pid FOR UPDATE;
        IF person.id IS NULL OR lower(btrim(person.name))<>lower(btrim(app.desired_name)) OR person.personnel_number<>app.desired_number
          OR EXISTS(SELECT 1 FROM public.sob_discord_accounts WHERE id=app.account_id AND personnel_id IS NOT NULL AND personnel_id<>pid)
          OR EXISTS(SELECT 1 FROM public.sob_discord_accounts WHERE personnel_id=pid AND id<>app.account_id)
          THEN RAISE EXCEPTION 'No matching available dossier; contact an administrator to resolve this claim'; END IF;
        -- Preserve all existing personnel records, status, billet and rank.
        -- A unique personnel_id constraint prevents concurrent duplicate links.
        UPDATE public.sob_discord_accounts SET personnel_id=pid WHERE id=app.account_id AND personnel_id IS NULL;
        IF FOUND THEN
          INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,recorded_by)
            VALUES(pid,'Discord account linked',day_now,actor);
        END IF;
        UPDATE public.sob_applications SET returning_personnel_id=pid WHERE id=aid;
        IF person.status IN ('Discharged','Retired') THEN
        old_slot := (SELECT previous_billet_id FROM public.sob_archive_periods WHERE personnel_id=pid AND ended_on IS NULL);
        IF old_slot IS NOT NULL THEN
          PERFORM 1 FROM public.sob_billet_slots WHERE id=old_slot FOR UPDATE;
          IF NOT EXISTS(SELECT 1 FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=old_slot AND s.active AND e.active) OR EXISTS(SELECT 1 FROM public.sob_personnel WHERE billet_slot_id=old_slot) THEN old_slot:=NULL; END IF;
        END IF;
        UPDATE public.sob_archive_periods SET ended_on=day_now WHERE personnel_id=pid AND ended_on IS NULL;
        UPDATE public.sob_personnel SET status='Active',archived_at=NULL,billet_slot_id=old_slot,updated_at=clock_timestamp() WHERE id=pid;
        INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,previous_value,new_value,recorded_by)
          VALUES(pid,'Reinstated',day_now,jsonb_build_object('status',person.status),jsonb_build_object('status','Active','billet_slot_id',old_slot),actor);
        END IF;
      END IF;
    END IF;
    UPDATE public.sob_applications SET state=CASE WHEN p_action='accept' THEN 'Accepted' ELSE 'Denied' END,decided_at=clock_timestamp(),decided_by=actor WHERE id=aid;
    INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value) VALUES(actor,'application.'||p_action,'application',aid::text,jsonb_build_object('personnel_id',pid));
    RETURN jsonb_build_object('saved',true);
  END;
  $function$;

CREATE OR REPLACE FUNCTION sob_private.da_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce((
   SELECT jsonb_build_object('account_id',a.id,'self',a.personnel_id,
      'leadership',(
       EXISTS (SELECT 1 FROM public.sob_account_roles r WHERE r.account_id=a.id AND r.role_id='administrator' AND r.scope_element_id IS NULL AND r.revoked_at IS NULL)
       OR (p.id IS NOT NULL AND cardinality(sob_private.leadership_scope_roots(a.id))>0)
      )
   ) FROM public.sob_discord_accounts a LEFT JOIN public.sob_personnel p ON p.id=a.personnel_id
   WHERE auth.uid() IS NOT NULL AND a.auth_user_id=auth.uid()
     AND (SELECT count(*) FROM auth.identities i WHERE i.user_id=auth.uid() AND i.provider='discord')=1
     AND EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id=auth.uid() AND i.provider='discord' AND i.provider_id=a.discord_user_id)
     AND (p.status NOT IN ('Discharged','Retired') OR p.id IS NULL)
 ),'{}'::jsonb)
$function$;
