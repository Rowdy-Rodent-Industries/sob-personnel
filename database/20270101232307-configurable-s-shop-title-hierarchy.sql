-- Independent S-Shop title catalog. Title priority and overview visibility are display-only.
CREATE TABLE public.sob_shop_titles(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id text NOT NULL REFERENCES public.sob_shops(id),
  name text NOT NULL CHECK (name=btrim(name) AND char_length(name) BETWEEN 1 AND 60),
  sort_order integer NOT NULL CHECK (sort_order>0),
  show_on_overview boolean NOT NULL DEFAULT false,
  CONSTRAINT sob_shop_titles_name_key UNIQUE(shop_id,name),
  CONSTRAINT sob_shop_titles_order_key UNIQUE(shop_id,sort_order) DEFERRABLE INITIALLY IMMEDIATE
);
ALTER TABLE public.sob_shop_titles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sob_shop_titles FROM PUBLIC,anon,authenticated;

-- Preserve every already assigned title and reproduce the former Head/Lead-first initial priority.
INSERT INTO public.sob_shop_titles(shop_id,name,sort_order,show_on_overview)
SELECT shop_id,title,
  row_number() OVER(PARTITION BY shop_id ORDER BY CASE WHEN title~*'\mhead\M' THEN 0 WHEN title~*'\mlead\M' THEN 1 ELSE 2 END,lower(title),title)::integer,
  title~*'\m(head|lead)\M'
FROM (SELECT DISTINCT shop_id,title FROM public.sob_shop_memberships WHERE title IS NOT NULL) a;
CREATE INDEX sob_shop_memberships_title_idx ON public.sob_shop_memberships(shop_id,title);
ALTER TABLE public.sob_shop_memberships ADD CONSTRAINT sob_shop_memberships_title_fkey
  FOREIGN KEY(shop_id,title) REFERENCES public.sob_shop_titles(shop_id,name) ON UPDATE CASCADE ON DELETE RESTRICT;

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
            'audit_admin',v_admin OR EXISTS(SELECT 1 FROM public.sob_account_roles WHERE account_id=v_actor AND role_id='audit_admin' AND scope_element_id IS NULL AND revoked_at IS NULL),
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
          'teams',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.shop_id,t.sort_order,t.id),'[]'::jsonb) FROM public.sob_shop_teams t),
          'shop_titles',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.shop_id,t.sort_order,t.id),'[]'::jsonb) FROM public.sob_shop_titles t),
          'shop_members',(SELECT coalesce(jsonb_agg(jsonb_build_object('personnel_id',m.personnel_id,'shop_id',m.shop_id,'team_id',m.team_id,'title',m.title)),'[]'::jsonb)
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
              WHERE r.revoked_at IS NULL AND r.role_id IN ('leadership','trainer','recruiter','administrator','s_shop_lead','audit_admin')));
        ELSIF p_action='grant' THEN
          v_person := (p_data->>'personnel_id')::uuid;
          v_role := p_data->>'role_id';
          v_root := nullif(p_data->>'scope_element_id','');
          IF v_role IS NULL OR v_role NOT IN ('leadership','trainer','recruiter','administrator','s_shop_lead','audit_admin') THEN RAISE EXCEPTION 'Invalid role'; END IF;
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
          v_target := (SELECT account_id FROM public.sob_account_roles WHERE id=v_grant AND revoked_at IS NULL AND role_id IN ('leadership','trainer','recruiter','administrator','s_shop_lead','audit_admin'));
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
  team_position integer;
  neighbor_id uuid;
  neighbor_position integer;
  direction text;
  moved_ids uuid[];
  old_titles jsonb;
  new_titles jsonb;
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

  IF p_action='save_shop_titles' THEN
    IF NOT (admin OR shop_lead) THEN RAISE EXCEPTION 'Administrator or S-Shop Lead required to manage shop-wide titles' USING ERRCODE='42501'; END IF;
    shop:=p_data->>'shop_id';
    -- The same shop lock is used by membership saves and team removal, so renames cannot race assignments.
    PERFORM 1 FROM public.sob_shops WHERE id=shop FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown S-Shop'; END IF;
    IF jsonb_typeof(p_data->'titles') IS DISTINCT FROM 'array' OR jsonb_typeof(p_data->'previous_titles') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select titles and previous title order'; END IF;
    IF jsonb_array_length(p_data->'titles')>250 THEN RAISE EXCEPTION 'A shop can have at most 250 titles'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'sort_order',t.sort_order,'show_on_overview',t.show_on_overview) ORDER BY t.sort_order,t.id),'[]'::jsonb)
      INTO old_titles FROM public.sob_shop_titles t WHERE t.shop_id=shop;
    IF old_titles IS DISTINCT FROM p_data->'previous_titles' THEN RAISE EXCEPTION 'Titles changed; reopen the editor'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean)
      WHERE x.name IS NULL OR char_length(btrim(x.name)) NOT BETWEEN 1 AND 60 OR x.show_on_overview IS NULL
        OR (x.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sob_shop_titles t WHERE t.shop_id=shop AND t.id=x.id)))
      OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean) WHERE x.id IS NOT NULL GROUP BY x.id HAVING count(*)>1)
      OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean) GROUP BY lower(btrim(x.name)) HAVING count(*)>1)
      THEN RAISE EXCEPTION 'Use distinct title names of 1–60 characters'; END IF;
    IF EXISTS(SELECT 1 FROM public.sob_shop_titles t JOIN public.sob_shop_memberships m ON m.shop_id=t.shop_id AND m.title=t.name
      WHERE t.shop_id=shop AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean) WHERE x.id=t.id))
      THEN RAISE EXCEPTION 'Unassign a title from every member before removing it'; END IF;
    DELETE FROM public.sob_shop_titles t WHERE t.shop_id=shop AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean) WHERE x.id=t.id);
    -- Temporary names permit a rename even when another existing title is being renamed away.
    -- ON UPDATE CASCADE keeps the corresponding existing membership rows intact.
    UPDATE public.sob_shop_titles t SET name='~'||gen_random_uuid()::text
      FROM jsonb_to_recordset(p_data->'titles') x(id uuid,name text,show_on_overview boolean)
      WHERE t.shop_id=shop AND t.id=x.id AND t.name IS DISTINCT FROM btrim(x.name);
    UPDATE public.sob_shop_titles t SET name=btrim(x.val->>'name'),sort_order=x.ord::integer,show_on_overview=(x.val->>'show_on_overview')::boolean
      FROM jsonb_array_elements(p_data->'titles') WITH ORDINALITY x(val,ord) WHERE t.shop_id=shop AND t.id=(x.val->>'id')::uuid;
    INSERT INTO public.sob_shop_titles(shop_id,name,sort_order,show_on_overview)
      SELECT shop,btrim(x.val->>'name'),x.ord::integer,(x.val->>'show_on_overview')::boolean
      FROM jsonb_array_elements(p_data->'titles') WITH ORDINALITY x(val,ord) WHERE x.val->>'id' IS NULL; 
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'sort_order',t.sort_order,'show_on_overview',t.show_on_overview) ORDER BY t.sort_order,t.id),'[]'::jsonb)
      INTO new_titles FROM public.sob_shop_titles t WHERE t.shop_id=shop;
    IF old_titles IS DISTINCT FROM new_titles THEN
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
        VALUES(actor,'shop.titles_updated','shop',shop,old_titles,new_titles);
    END IF;
    RETURN jsonb_build_object('saved',true);
  END IF;

  IF p_action IN ('create_team','rename_team','move_team','delete_team','save_memberships','save_team_memberships') THEN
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
        INSERT INTO public.sob_shop_teams(id,shop_id,name,sort_order)
          VALUES(team,shop,team_name,(SELECT coalesce(max(t.sort_order),0)+1 FROM public.sob_shop_teams t WHERE t.shop_id=shop));
      ELSE
        UPDATE public.sob_shop_teams SET name=team_name WHERE id=team AND shop_id=shop;
      END IF;
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value)
        VALUES(actor,'shop.'||p_action,'shop_team',team::text,jsonb_build_object('shop_id',shop,'name',team_name));
    ELSIF p_action IN ('move_team','delete_team') THEN
      shop:=p_data->>'shop_id';
      team:=(p_data->>'team_id')::uuid;
      PERFORM 1 FROM public.sob_shops WHERE id=shop FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown S-Shop'; END IF;
      SELECT t.name,t.sort_order INTO team_name,team_position FROM public.sob_shop_teams t WHERE t.id=team AND t.shop_id=shop FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Team not found; refresh the page'; END IF;
      IF p_action='move_team' THEN
        direction:=p_data->>'direction';
        IF direction IS NULL OR direction NOT IN ('up','down') THEN RAISE EXCEPTION 'Choose up or down'; END IF;
        SELECT t.id,t.sort_order INTO neighbor_id,neighbor_position
          FROM public.sob_shop_teams t WHERE t.shop_id=shop AND
          ((direction='up' AND t.sort_order<team_position) OR (direction='down' AND t.sort_order>team_position))
          ORDER BY CASE WHEN direction='up' THEN -t.sort_order ELSE t.sort_order END LIMIT 1 FOR UPDATE;
        IF neighbor_id IS NULL OR neighbor_id IS DISTINCT FROM (p_data->>'neighbor_id')::uuid THEN RAISE EXCEPTION 'Team order changed; refresh the page'; END IF;
        UPDATE public.sob_shop_teams SET sort_order=CASE WHEN id=team THEN neighbor_position ELSE team_position END
          WHERE shop_id=shop AND id IN (team,neighbor_id);
        INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
          VALUES(actor,'shop.move_team','shop_team',team::text,jsonb_build_object('shop_id',shop,'sort_order',team_position),jsonb_build_object('shop_id',shop,'sort_order',neighbor_position,'swapped_with',neighbor_id));
      ELSE
        IF coalesce(p_data->>'confirmed','')<>'true' THEN RAISE EXCEPTION 'Confirm team removal'; END IF;
        -- Preserve existing staffing restrictions: a scoped leader may not unassign personnel outside their scope.
        IF NOT (admin OR shop_lead) AND EXISTS(
          SELECT 1 FROM public.sob_shop_memberships m JOIN public.sob_personnel p ON p.id=m.personnel_id LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
          WHERE m.shop_id=shop AND m.team_id=team AND
            (p.status IN ('Discharged','Retired','Reserve') OR NOT (brigade OR coalesce(s.element_id=ANY(scoped),false)))
        ) THEN RAISE EXCEPTION 'S-Shop Lead or administrator must remove this team because it contains members outside your staffing scope' USING ERRCODE='42501'; END IF;
        SELECT coalesce(array_agg(m.personnel_id),ARRAY[]::uuid[]) INTO moved_ids FROM public.sob_shop_memberships m WHERE m.shop_id=shop AND m.team_id=team;
        -- Retain the removed team's title as department staff; merge only an identical existing title.
        INSERT INTO public.sob_shop_memberships(personnel_id,shop_id,team_id,title)
          SELECT m.personnel_id,m.shop_id,NULL,m.title FROM public.sob_shop_memberships m WHERE m.shop_id=shop AND m.team_id=team
          ON CONFLICT DO NOTHING;
        DELETE FROM public.sob_shop_memberships m WHERE m.shop_id=shop AND m.team_id=team;
        DELETE FROM public.sob_shop_teams WHERE id=team AND shop_id=shop;
        INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
          VALUES(actor,'shop.delete_team','shop_team',team::text,jsonb_build_object('shop_id',shop,'name',team_name,'sort_order',team_position),jsonb_build_object('members_moved_to_department_staff',cardinality(moved_ids)));
        INSERT INTO public.sob_notifications(recipient_account_id,title,body,target_type,target_id)
          SELECT a.id,'S-Shop team removed','One of your teams was removed; its title is now listed under department staff. Your other assignments remain unchanged.','shops',a.personnel_id::text
          FROM public.sob_discord_accounts a WHERE a.personnel_id=ANY(moved_ids);
      END IF;
    ELSE
      IF p_action='save_memberships' THEN RAISE EXCEPTION 'Membership editor has been updated; refresh the page before saving'; END IF;
      -- Serialize membership writes with team removal and creation, in a stable lock order.
      PERFORM 1 FROM public.sob_shops ORDER BY id FOR UPDATE;
      pid:=(p_data->>'personnel_id')::uuid;
      PERFORM 1 FROM public.sob_personnel p LEFT JOIN public.sob_billet_slots s ON s.id=p.billet_slot_id
        WHERE p.id=pid AND p.status NOT IN ('Discharged','Retired')
        AND (admin OR shop_lead OR (p.status<>'Reserve' AND (brigade OR s.element_id=ANY(scoped)))) FOR UPDATE OF p;
      IF NOT FOUND THEN RAISE EXCEPTION 'Personnel outside your staffing scope' USING ERRCODE='42501'; END IF;
      IF jsonb_typeof(p_data->'memberships') IS DISTINCT FROM 'array' OR jsonb_typeof(p_data->'previous_memberships') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select S-Shop memberships'; END IF;
      -- Compare canonical sets so order in the browser is irrelevant, without losing stale-write protection.
      SELECT coalesce(jsonb_agg(jsonb_build_object('shop_id',m.shop_id,'team_id',m.team_id,'title',m.title) ORDER BY m.shop_id,m.team_id NULLS FIRST,m.title NULLS FIRST),'[]'::jsonb)
        INTO old_members FROM public.sob_shop_memberships m WHERE m.personnel_id=pid;
      IF old_members IS DISTINCT FROM (
        SELECT coalesce(jsonb_agg(jsonb_build_object('shop_id',x.shop_id,'team_id',x.team_id,'title',x.title) ORDER BY x.shop_id,x.team_id NULLS FIRST,x.title NULLS FIRST),'[]'::jsonb)
        FROM jsonb_to_recordset(p_data->'previous_memberships') x(shop_id text,team_id uuid,title text)
      ) THEN RAISE EXCEPTION 'Memberships changed; reopen the editor'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text)
        WHERE char_length(btrim(coalesce(x.title,'')))>60 OR x.shop_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.sob_shops s WHERE s.id=x.shop_id)
        OR (x.team_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sob_shop_teams t WHERE t.id=x.team_id AND t.shop_id=x.shop_id)))
        OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text) WHERE x.team_id IS NOT NULL GROUP BY x.shop_id,x.team_id HAVING count(*)>1)
        OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text) WHERE x.team_id IS NULL GROUP BY x.shop_id,nullif(btrim(x.title),'') HAVING count(*)>1)
        THEN RAISE EXCEPTION 'Invalid or duplicate S-Shop/team assignment'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text)
        WHERE nullif(btrim(x.title),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sob_shop_titles t WHERE t.shop_id=x.shop_id AND t.name=btrim(x.title)))
        THEN RAISE EXCEPTION 'Choose an existing S-Shop title or ask a title manager to add it'; END IF;
      -- Remove only assignments not in the submitted set; keep untouched rows and their IDs.
      DELETE FROM public.sob_shop_memberships m WHERE m.personnel_id=pid AND NOT EXISTS(
        SELECT 1 FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text)
        WHERE x.shop_id=m.shop_id AND x.team_id IS NOT DISTINCT FROM m.team_id
          AND (x.team_id IS NOT NULL OR nullif(btrim(x.title),'') IS NOT DISTINCT FROM m.title));
      INSERT INTO public.sob_shop_memberships(personnel_id,shop_id,team_id,title)
        SELECT pid,x.shop_id,x.team_id,nullif(btrim(x.title),'') FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text)
        WHERE x.team_id IS NOT NULL
        ON CONFLICT(personnel_id,shop_id,team_id) WHERE team_id IS NOT NULL DO UPDATE SET title=excluded.title
        WHERE sob_shop_memberships.title IS DISTINCT FROM excluded.title;
      INSERT INTO public.sob_shop_memberships(personnel_id,shop_id,team_id,title)
        SELECT pid,x.shop_id,NULL,nullif(btrim(x.title),'') FROM jsonb_to_recordset(p_data->'memberships') x(shop_id text,team_id uuid,title text)
        WHERE x.team_id IS NULL ON CONFLICT DO NOTHING;
      SELECT coalesce(jsonb_agg(jsonb_build_object('shop_id',m.shop_id,'team_id',m.team_id,'title',m.title) ORDER BY m.shop_id,m.team_id NULLS FIRST,m.title NULLS FIRST),'[]'::jsonb)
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
  IF p_action='audit_overview' THEN
    IF NOT admin AND NOT coalesce((access_info->>'audit_admin')::boolean,false) THEN RAISE EXCEPTION 'Audit administrator access required' USING ERRCODE='42501'; END IF;
    RETURN sob_private.paperwork_audit_overview(p_data);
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
$function$
;
