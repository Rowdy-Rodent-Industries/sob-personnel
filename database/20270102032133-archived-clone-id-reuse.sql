-- Clone IDs are unique only among current members. Archived dossiers retain historical IDs.
-- Current identity resolution remains UUID based; former name/ID collisions require explicit review.
CREATE UNIQUE INDEX sob_personnel_current_number_unique ON public.sob_personnel (personnel_number) WHERE status NOT IN ('Discharged','Retired');
CREATE INDEX sob_personnel_historical_identity_idx ON public.sob_personnel (personnel_number,lower(btrim(name)));
ALTER TABLE public.sob_personnel DROP CONSTRAINT sob_personnel_personnel_number_key;
CREATE OR REPLACE FUNCTION sob_private.manage_personnel(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
    DECLARE
      v_context jsonb;
      v_actor uuid;
      v_id uuid;
      v_old public.sob_personnel%ROWTYPE;
      v_new public.sob_personnel%ROWTYPE;
      v_slot text;
      v_company text;
      v_spec text;
      v_status text;
      v_name text;
      v_number text;
      v_rank text;
      v_joined date;
      v_commando text;
      v_account uuid;
      v_period uuid;
      v_note text;
      v_day date := (now() AT TIME ZONE 'America/New_York')::date;
    BEGIN
      IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
      v_context := sob_private.get_access_context();
      IF v_context->>'state' IS DISTINCT FROM 'Administrator' OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_context->'roles') r
        WHERE r->>'id'='administrator' AND r->'scope_element_id'='null'::jsonb
      ) THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
      v_actor := (SELECT id FROM public.sob_discord_accounts WHERE auth_user_id=auth.uid());
      IF v_actor IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.sob_account_roles
        WHERE account_id=v_actor AND role_id='administrator' AND scope_element_id IS NULL AND revoked_at IS NULL
      ) THEN RAISE EXCEPTION 'Administrator grant required' USING ERRCODE='42501'; END IF;

      IF p_action='catalogs' THEN
        RETURN jsonb_build_object(
          'ranks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY category,sort_order),'[]'::jsonb) FROM public.sob_ranks),
          'specializations',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',code,'name',name) ORDER BY name),'[]'::jsonb) FROM public.sob_specializations)
        );
      END IF;
      IF p_action IS NULL OR p_action NOT IN ('detail','create','edit','archive','restore','reserve','return','link') THEN
        RAISE EXCEPTION 'Unsupported personnel action';
      END IF;
      IF p_action<>'create' THEN
        v_id := (p_data->>'id')::uuid;
        -- Lock before validating the edit revision and changing lifecycle state.
        PERFORM 1 FROM public.sob_personnel WHERE id=v_id FOR UPDATE;
        v_old := (SELECT p FROM public.sob_personnel p WHERE p.id=v_id);
        IF v_old.id IS NULL THEN RAISE EXCEPTION 'Personnel record not found'; END IF;
        IF p_action='detail' THEN
          RETURN jsonb_build_object(
            'person',to_jsonb(v_old),
            'discord_user_id',(SELECT discord_user_id FROM public.sob_discord_accounts WHERE personnel_id=v_id),
            'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('event_type',event_type,'effective_on',effective_on,'previous_value',previous_value,'new_value',new_value,'private_notes',private_notes) ORDER BY recorded_at DESC),'[]'::jsonb) FROM public.sob_service_history WHERE personnel_id=v_id)
          );
        END IF;
        IF (p_data->>'revision')::timestamptz IS DISTINCT FROM v_old.updated_at THEN
          RAISE EXCEPTION 'Record changed. Reopen the editor and try again.';
        END IF;
      ELSE
        v_id := gen_random_uuid();
      END IF;
      v_note := nullif(btrim(p_data->>'notes'),'');
      IF char_length(v_note)>2000 THEN RAISE EXCEPTION 'Notes must be 2000 characters or fewer'; END IF;

      IF p_action IN ('create','edit') THEN
        IF p_action='edit' AND v_old.status IN ('Discharged','Retired') THEN
          RAISE EXCEPTION 'Restore this member before editing';
        END IF;
        v_name := btrim(p_data->>'name');
        v_number := p_data->>'personnel_number';
        v_rank := p_data->>'rank_id';
        v_company := nullif(p_data->>'preferred_company_id','');
        v_spec := nullif(p_data->>'preferred_specialization','');
        v_slot := nullif(p_data->>'billet_slot_id','');
        v_joined := (p_data->>'joined_on')::date;
        v_commando:=CASE WHEN p_data?'commando_number' THEN nullif(btrim(p_data->>'commando_number'),'') ELSE v_old.commando_number END;
        IF v_commando IS NOT NULL AND v_commando !~ '^[0-9]{2,3}$' THEN RAISE EXCEPTION 'Enter a two- or three-digit Commando number'; END IF;
        v_status := coalesce(p_data->>'status','Active');
        IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 40 OR v_number IS NULL OR v_number !~ '^[0-9]{4}$' THEN
          RAISE EXCEPTION 'Enter a name and exactly four digits';
        END IF;
        IF v_joined IS NULL OR v_joined>v_day THEN RAISE EXCEPTION 'Enter a valid join date'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.sob_ranks WHERE id=v_rank) THEN RAISE EXCEPTION 'Invalid rank'; END IF;
        IF v_status NOT IN ('Active','LOA','Inactive','Reserve') OR
          (v_status='Reserve' AND (p_action='create' OR v_old.status IS DISTINCT FROM 'Reserve')) OR
          (v_old.status='Reserve' AND v_status<>'Reserve') THEN
          RAISE EXCEPTION 'Use the separate reserve approval or return action';
        END IF;
        IF v_company IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sob_elements WHERE id=v_company AND active AND kind='company') THEN RAISE EXCEPTION 'Invalid preferred company'; END IF;
        IF v_spec IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sob_specializations WHERE code=v_spec) THEN RAISE EXCEPTION 'Invalid preferred specialization'; END IF;
        IF EXISTS (SELECT 1 FROM public.sob_personnel WHERE personnel_number=v_number AND id<>v_id AND status NOT IN ('Discharged','Retired')) THEN RAISE EXCEPTION 'Personnel number already exists'; END IF;
        IF EXISTS (SELECT 1 FROM public.sob_personnel WHERE lower(btrim(name))=lower(v_name) AND status NOT IN ('Discharged','Retired') AND id<>v_id) THEN RAISE EXCEPTION 'Active personnel name already exists'; END IF;
        IF EXISTS (SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND (desired_number=v_number OR lower(btrim(desired_name))=lower(v_name))) THEN RAISE EXCEPTION 'Name or number reserved by pending recruitment'; END IF;
        IF v_slot IS NOT NULL THEN
          IF v_status='Reserve' THEN RAISE EXCEPTION 'Reservists cannot occupy a billet'; END IF;
          PERFORM 1 FROM public.sob_billet_slots WHERE id=v_slot FOR UPDATE;
          IF NOT EXISTS (SELECT 1 FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=v_slot AND s.active AND e.active) THEN RAISE EXCEPTION 'Invalid or inactive billet'; END IF;
          IF EXISTS (SELECT 1 FROM public.sob_personnel WHERE billet_slot_id=v_slot AND id<>v_id) THEN RAISE EXCEPTION 'Billet is occupied'; END IF;
          IF v_slot IS DISTINCT FROM v_old.billet_slot_id AND EXISTS (
            SELECT 1 FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=v_slot AND e.kind='warden'
          ) AND EXISTS (
            SELECT 1 FROM public.sob_specialization_training t WHERE t.specialization_code='Warden'
              AND NOT EXISTS (SELECT 1 FROM public.sob_personnel_training q WHERE q.personnel_id=v_id AND q.training_id=t.training_id)
          ) THEN RAISE EXCEPTION 'Warden requires all eight recorded training qualifications'; END IF;
        END IF;
        IF p_action='create' THEN
          INSERT INTO public.sob_personnel(id,personnel_number,name,rank_id,status,joined_on,preferred_company_id,preferred_specialization,billet_slot_id,commando_number)
          VALUES(v_id,v_number,v_name,v_rank,v_status,v_joined,v_company,v_spec,v_slot,v_commando);
        ELSE
          UPDATE public.sob_personnel SET personnel_number=v_number,name=v_name,rank_id=v_rank,status=v_status,joined_on=v_joined,commando_number=v_commando,
            preferred_company_id=v_company,preferred_specialization=v_spec,billet_slot_id=v_slot,updated_at=clock_timestamp()
          WHERE id=v_id;
        END IF;

      ELSIF p_action='archive' THEN
        IF v_old.status IN ('Discharged','Retired') THEN RAISE EXCEPTION 'Already archived'; END IF;
        v_status := p_data->>'status';
        IF v_status IS NULL OR v_status NOT IN ('Discharged','Retired') THEN RAISE EXCEPTION 'Select an archive disposition'; END IF;
        IF EXISTS (SELECT 1 FROM public.sob_discord_accounts WHERE id=v_actor AND personnel_id=v_id) THEN RAISE EXCEPTION 'Cannot archive your own administrator account'; END IF;
        UPDATE public.sob_reserve_periods SET ended_on=v_day WHERE personnel_id=v_id AND ended_on IS NULL;
        INSERT INTO public.sob_archive_periods(personnel_id,disposition,started_on,previous_billet_id,private_reason,approved_by)
          VALUES(v_id,v_status,v_day,v_old.billet_slot_id,v_note,v_actor);
        UPDATE public.sob_personnel SET status=v_status,archived_at=clock_timestamp(),billet_slot_id=NULL,updated_at=clock_timestamp() WHERE id=v_id;
      ELSIF p_action='restore' THEN
        IF v_old.status NOT IN ('Discharged','Retired') THEN RAISE EXCEPTION 'Not archived'; END IF;
        v_name := coalesce(nullif(btrim(p_data->>'new_name'),''),v_old.name);
        v_number := coalesce(nullif(btrim(p_data->>'new_number'),''),v_old.personnel_number);
        IF v_number !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Enter an available four-digit Clone ID'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE id<>v_id AND personnel_number=v_number AND status NOT IN ('Discharged','Retired')) THEN
          RAISE EXCEPTION 'Former Clone ID is in use. Enter an available replacement Clone ID before reinstating this member';
        END IF;
        IF EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND desired_number=v_number) THEN
          RAISE EXCEPTION 'Clone ID reserved by pending recruitment; choose another number';
        END IF;
        IF char_length(v_name) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Enter a name between 1 and 40 characters'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE id<>v_id AND lower(btrim(name))=lower(btrim(v_name)) AND status NOT IN ('Discharged','Retired')) THEN
          RAISE EXCEPTION 'Former name is in use. Enter an available new name before reinstating this member';
        END IF;
        IF EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND lower(btrim(desired_name))=lower(btrim(v_name))) THEN
          RAISE EXCEPTION 'Name reserved by pending recruitment; choose another name';
        END IF;
        v_period := (SELECT id FROM public.sob_archive_periods WHERE personnel_id=v_id AND ended_on IS NULL);
        v_slot := (SELECT previous_billet_id FROM public.sob_archive_periods WHERE id=v_period);
        IF v_slot IS NOT NULL THEN
          PERFORM 1 FROM public.sob_billet_slots WHERE id=v_slot FOR UPDATE;
          IF NOT EXISTS (SELECT 1 FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=v_slot AND s.active AND e.active)
            OR EXISTS (SELECT 1 FROM public.sob_personnel WHERE billet_slot_id=v_slot) THEN v_slot := NULL; END IF;
        END IF;
        UPDATE public.sob_archive_periods SET ended_on=v_day WHERE id=v_period;
        UPDATE public.sob_personnel SET name=v_name,personnel_number=v_number,status='Active',archived_at=NULL,billet_slot_id=v_slot,updated_at=clock_timestamp() WHERE id=v_id;
      ELSIF p_action='reserve' THEN
        IF v_old.status NOT IN ('Active','Inactive','LOA') THEN RAISE EXCEPTION 'Only current non-reservists can enter reserves'; END IF;
        INSERT INTO public.sob_reserve_periods(personnel_id,started_on,previous_billet_id,command_notes,approved_by)
          VALUES(v_id,v_day,v_old.billet_slot_id,v_note,v_actor);
        UPDATE public.sob_personnel SET status='Reserve',billet_slot_id=NULL,updated_at=clock_timestamp() WHERE id=v_id;
      ELSIF p_action='return' THEN
        IF v_old.status<>'Reserve' THEN RAISE EXCEPTION 'Not a reservist'; END IF;
        UPDATE public.sob_reserve_periods SET ended_on=v_day WHERE personnel_id=v_id AND ended_on IS NULL;
        UPDATE public.sob_personnel SET status='Active',billet_slot_id=NULL,updated_at=clock_timestamp() WHERE id=v_id;
      ELSIF p_action='link' THEN
        IF v_old.status IN ('Discharged','Retired') THEN RAISE EXCEPTION 'Restore this member before linking'; END IF;
        IF (p_data->>'discord_user_id') IS NULL OR (p_data->>'discord_user_id') !~ '^[0-9]{17,20}$' THEN RAISE EXCEPTION 'Enter the Discord user ID'; END IF;
        PERFORM 1 FROM public.sob_discord_accounts WHERE discord_user_id=p_data->>'discord_user_id' FOR UPDATE;
        v_account := (SELECT id FROM public.sob_discord_accounts WHERE discord_user_id=p_data->>'discord_user_id' AND auth_user_id IS NOT NULL);
        IF v_account IS NULL THEN RAISE EXCEPTION 'This Discord user must first sign into the portal'; END IF;
        IF EXISTS (SELECT 1 FROM public.sob_discord_accounts WHERE id=v_account AND personnel_id IS NOT NULL AND personnel_id<>v_id)
          OR EXISTS (SELECT 1 FROM public.sob_discord_accounts WHERE personnel_id=v_id AND id<>v_account) THEN
          RAISE EXCEPTION 'Account or dossier is already linked; no existing link was replaced';
        END IF;
        UPDATE public.sob_discord_accounts SET personnel_id=v_id WHERE id=v_account;
        UPDATE public.sob_personnel SET updated_at=clock_timestamp() WHERE id=v_id;
      END IF;

      v_new := (SELECT p FROM public.sob_personnel p WHERE p.id=v_id);
      INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,previous_value,new_value,private_notes,recorded_by)
        VALUES(v_id,CASE p_action WHEN 'create' THEN 'Enlistment' WHEN 'edit' THEN 'Personnel edited' WHEN 'archive' THEN 'Archived' WHEN 'restore' THEN 'Reinstated' WHEN 'reserve' THEN 'Reserves approved' WHEN 'return' THEN 'Returned from reserves' ELSE 'Discord account linked' END,
          CASE WHEN p_action='create' THEN v_new.joined_on ELSE v_day END,
          CASE WHEN p_action='create' THEN NULL ELSE to_jsonb(v_old) END,to_jsonb(v_new),v_note,v_actor);
      INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,before_value,after_value)
        VALUES(v_actor,'personnel.'||p_action,'personnel',v_id::text,CASE WHEN p_action='create' THEN NULL ELSE to_jsonb(v_old) END,
          to_jsonb(v_new)||CASE WHEN p_action='link' THEN jsonb_build_object('linked_account_id',v_account) ELSE '{}'::jsonb END);
      RETURN jsonb_build_object('id',v_id,'status',v_new.status,'saved',true);
    END;
    $function$;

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
    new_nm text;
    num text;
    new_num text;
    match_ids uuid[];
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
        new_nm := nullif(btrim(p_data->>'new_name'),'');
        new_num := nullif(btrim(p_data->>'new_number'),'');
        IF new_num IS NOT NULL AND new_num !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Enter a four-digit replacement Clone ID'; END IF;
        IF new_nm IS NOT NULL AND char_length(new_nm) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Enter a replacement name between 1 and 40 characters'; END IF;
        -- Unlinked claims are deliberately not looked up here: only command
        -- can resolve a claim after independently verifying the member.
        IF own_person IS NOT NULL THEN
        person := (SELECT p FROM public.sob_personnel p WHERE p.id=own_person AND p.status IN ('Discharged','Retired'));
        IF person.id IS NULL OR lower(btrim(person.name))<>lower(nm) OR person.personnel_number<>num THEN RAISE EXCEPTION 'Details do not match your linked former dossier; contact command'; END IF;
        END IF;
        -- For an unlinked existing-member claim, do not look up or disclose the former dossier.
        -- When a replacement is requested (or this is a verified former member), validate name availability.
        IF own_person IS NOT NULL OR new_num IS NOT NULL THEN
          IF EXISTS(SELECT 1 FROM public.sob_personnel p WHERE p.personnel_number=coalesce(new_num,num) AND p.status NOT IN ('Discharged','Retired') AND p.id IS DISTINCT FROM own_person) THEN
            RAISE EXCEPTION 'Clone ID is in use. Choose an available replacement Clone ID';
          END IF;
          IF EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND desired_number=coalesce(new_num,num)) THEN
            RAISE EXCEPTION 'Clone ID reserved by pending recruitment; choose another number';
          END IF;
        END IF;
        IF own_person IS NOT NULL OR new_nm IS NOT NULL THEN
          IF EXISTS(SELECT 1 FROM public.sob_personnel p WHERE lower(btrim(p.name))=lower(coalesce(new_nm,nm))
            AND p.status NOT IN ('Discharged','Retired') AND p.id IS DISTINCT FROM own_person) THEN
            RAISE EXCEPTION 'Name is in use. Choose an available replacement name';
          END IF;
          IF EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND lower(btrim(desired_name))=lower(coalesce(new_nm,nm))) THEN
            RAISE EXCEPTION 'Name reserved by pending recruitment; choose another name';
          END IF;
        END IF;
      ELSE
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE lower(btrim(name))=lower(nm) AND status NOT IN ('Discharged','Retired'))
          OR EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND lower(btrim(desired_name))=lower(nm)) THEN RAISE EXCEPTION 'Name already in use or reserved'; END IF;
        IF EXISTS(SELECT 1 FROM public.sob_personnel WHERE personnel_number=num AND status NOT IN ('Discharged','Retired'))
          OR EXISTS(SELECT 1 FROM public.sob_applications WHERE kind='New' AND state='Pending' AND desired_number=num) THEN RAISE EXCEPTION 'Personnel number already in use or reserved'; END IF;
      END IF;
      IF p_action='check' THEN RETURN jsonb_build_object('available',true); END IF;
      aid := gen_random_uuid();
      IF request_kind='Returning' THEN
        IF char_length(coalesce(p_data->>'details','')) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Provide a brief explanation for command'; END IF;
        INSERT INTO public.sob_applications(id,account_id,kind,wizard_step,desired_name,desired_number,returning_personnel_id,return_details,submitted_at)
          VALUES(aid,actor,'Returning',6,nm,num,own_person,jsonb_build_object('details',p_data->>'details','new_name',new_nm,'new_number',new_num),clock_timestamp());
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
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'state',a.state,'name',a.desired_name,'number',a.desired_number,'company',e.name,'spec',a.preferred_specialization,'source',a.recruitment_source,'referral',a.referral_detail,'details',CASE WHEN a.kind<>'Returning' OR admin THEN a.return_details->>'details' END,'new_name',CASE WHEN a.kind='Returning' AND admin THEN a.return_details->>'new_name' END,'new_number',CASE WHEN a.kind='Returning' AND admin THEN a.return_details->>'new_number' END,'reference',CASE WHEN a.kind='Returning' AND admin THEN left(replace(a.id::text,'-',''),12) END,'can_decide',a.kind='New' OR admin,'submitted',a.submitted_at,'confirmed',a.eligibility_confirmed AND a.progression_acknowledged AND a.orientation_confirmed AND a.discord_walkthrough_confirmed) ORDER BY a.created_at DESC),'[]'::jsonb)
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
      IF app.state='Accepted' AND app.returning_personnel_id IS NOT NULL THEN
        match_ids := ARRAY[app.returning_personnel_id];
      ELSE
        SELECT array_agg(p.id) INTO match_ids FROM public.sob_personnel p
          WHERE p.personnel_number=app.desired_number AND lower(btrim(p.name))=lower(btrim(app.desired_name))
          AND (app.returning_personnel_id IS NULL OR p.id=app.returning_personnel_id);
      END IF;
      IF coalesce(cardinality(match_ids),0)<>1 THEN
        RETURN jsonb_build_object('matched',false,'ambiguous',coalesce(cardinality(match_ids),0)>1);
      END IF;
      SELECT p.* INTO person FROM public.sob_personnel p WHERE p.id=match_ids[1];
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
        IF app.returning_personnel_id IS NOT NULL THEN
          pid := app.returning_personnel_id;
        ELSE
          SELECT array_agg(p.id) INTO match_ids FROM public.sob_personnel p WHERE p.personnel_number=app.desired_number AND lower(btrim(p.name))=lower(btrim(app.desired_name));
          IF coalesce(cardinality(match_ids),0)<>1 THEN
            RAISE EXCEPTION 'No unique matching dossier. Verify the member and resolve the claim through the personnel editor';
          END IF;
          pid := match_ids[1];
        END IF;
        SELECT * INTO person FROM public.sob_personnel p WHERE p.id=pid FOR UPDATE;
        IF person.id IS NULL OR lower(btrim(person.name))<>lower(btrim(app.desired_name)) OR person.personnel_number<>app.desired_number
          OR EXISTS(SELECT 1 FROM public.sob_discord_accounts WHERE id=app.account_id AND personnel_id IS NOT NULL AND personnel_id<>pid)
          OR EXISTS(SELECT 1 FROM public.sob_discord_accounts WHERE personnel_id=pid AND id<>app.account_id)
          THEN RAISE EXCEPTION 'No matching available dossier; contact an administrator to resolve this claim'; END IF;
        new_nm := coalesce(nullif(btrim(p_data->>'new_name'),''),nullif(btrim(app.return_details->>'new_name'),''),person.name);
        new_num := coalesce(nullif(btrim(p_data->>'new_number'),''),nullif(btrim(app.return_details->>'new_number'),''),person.personnel_number);
        IF new_num !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Enter an available four-digit Clone ID'; END IF;
        IF char_length(new_nm) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Enter a name between 1 and 40 characters'; END IF;
        IF person.status IN ('Discharged','Retired') THEN
          IF EXISTS(SELECT 1 FROM public.sob_personnel p WHERE p.id<>pid AND p.status NOT IN ('Discharged','Retired') AND p.personnel_number=new_num) THEN
            RAISE EXCEPTION 'Former Clone ID is in use. Verify an available replacement Clone ID before approval';
          END IF;
          IF EXISTS(SELECT 1 FROM public.sob_applications a WHERE a.kind='New' AND a.state='Pending' AND a.desired_number=new_num) THEN
            RAISE EXCEPTION 'Clone ID reserved by pending recruitment; choose another number';
          END IF;
          IF EXISTS(SELECT 1 FROM public.sob_personnel p WHERE p.id<>pid AND p.status NOT IN ('Discharged','Retired') AND lower(btrim(p.name))=lower(btrim(new_nm))) THEN
            RAISE EXCEPTION 'Former name is in use. Verify an available replacement name with the member before approval';
          END IF;
          IF EXISTS(SELECT 1 FROM public.sob_applications a WHERE a.kind='New' AND a.state='Pending' AND lower(btrim(a.desired_name))=lower(btrim(new_nm))) THEN
            RAISE EXCEPTION 'Name reserved by pending recruitment; choose another name';
          END IF;
        ELSIF new_nm IS DISTINCT FROM person.name OR new_num IS DISTINCT FROM person.personnel_number THEN
          RAISE EXCEPTION 'Existing active personnel must use the personnel editor to change names or Clone IDs';
        END IF;
        -- Preserve all existing personnel records, identity, billet and rank.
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
        UPDATE public.sob_personnel SET name=new_nm,personnel_number=new_num,status='Active',archived_at=NULL,billet_slot_id=old_slot,updated_at=clock_timestamp() WHERE id=pid;
        UPDATE public.sob_applications SET return_details=coalesce(return_details,'{}'::jsonb)||jsonb_build_object('new_name',new_nm,'new_number',new_num) WHERE id=aid;
        INSERT INTO public.sob_service_history(personnel_id,event_type,effective_on,previous_value,new_value,recorded_by)
          VALUES(pid,'Reinstated',day_now,jsonb_build_object('status',person.status,'name',person.name,'personnel_number',person.personnel_number),jsonb_build_object('status','Active','billet_slot_id',old_slot,'name',new_nm,'personnel_number',new_num),actor);
        END IF;
      END IF;
    END IF;
    UPDATE public.sob_applications SET state=CASE WHEN p_action='accept' THEN 'Accepted' ELSE 'Denied' END,decided_at=clock_timestamp(),decided_by=actor WHERE id=aid;
    INSERT INTO public.sob_audit_log(actor_account_id,action,target_type,target_id,after_value) VALUES(actor,'application.'||p_action,'application',aid::text,jsonb_build_object('personnel_id',pid));
    RETURN jsonb_build_object('saved',true);
  END;
  $function$;
