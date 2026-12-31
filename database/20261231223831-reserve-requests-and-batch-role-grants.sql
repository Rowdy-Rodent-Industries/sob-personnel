CREATE TABLE sob_private.reserve_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 personnel_id uuid NOT NULL REFERENCES public.sob_personnel(id),
 requested_by uuid NOT NULL REFERENCES public.sob_discord_accounts(id),
 reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
 state text NOT NULL DEFAULT 'Pending' CHECK (state IN ('Pending','Approved','Declined')),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decided_at timestamptz,
 decided_by uuid REFERENCES public.sob_discord_accounts(id),
 decision_note text CHECK (char_length(decision_note)<=2000),
 CHECK ((state='Pending' AND decided_at IS NULL AND decided_by IS NULL) OR (state<>'Pending' AND decided_at IS NOT NULL AND decided_by IS NOT NULL))
);
ALTER TABLE sob_private.reserve_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sob_private.reserve_requests FROM PUBLIC, anon, authenticated;
CREATE UNIQUE INDEX reserve_requests_one_pending ON sob_private.reserve_requests(personnel_id) WHERE state='Pending';
CREATE INDEX reserve_requests_person_date ON sob_private.reserve_requests(personnel_id,requested_at DESC);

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
    $function$
;
