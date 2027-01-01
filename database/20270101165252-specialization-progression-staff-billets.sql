-- Use the same active-billet rule for progression and passed FTX/exam records.
-- Warden keeps its separate progression rules.
CREATE FUNCTION sob_private.specialization_billet_eligible(p_slot text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sob_billet_slots s
    JOIN public.sob_elements e ON e.id=s.element_id AND e.active
    LEFT JOIN public.sob_elements parent ON parent.id=e.parent_id AND parent.active
    WHERE s.id=p_slot AND s.active
      AND (e.kind='squad' OR (e.kind='headquarters' AND parent.kind IN ('brigade','company','platoon')))
  );
$$;
REVOKE ALL ON FUNCTION sob_private.specialization_billet_eligible(text) FROM PUBLIC,anon,authenticated;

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
    scope_ids:=ARRAY(WITH RECURSIVE tree(id) AS (
      SELECT e.id FROM public.sob_account_roles r JOIN public.sob_elements e ON e.id=r.scope_element_id WHERE r.account_id=actor AND r.role_id='leadership' AND r.revoked_at IS NULL AND e.active
      UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
    ) SELECT id FROM tree);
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

