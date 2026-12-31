CREATE OR REPLACE FUNCTION sob_private.discord_bot(p_action text,p_data jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 scope_ids:=ARRAY(WITH RECURSIVE tree(id) AS (
   SELECT e.id FROM public.sob_account_roles r JOIN public.sob_elements e ON e.id=r.scope_element_id WHERE r.account_id=actor AND r.role_id='leadership' AND r.revoked_at IS NULL AND e.active
   UNION SELECT e.id FROM public.sob_elements e JOIN tree t ON e.parent_id=t.id WHERE e.active
 ) SELECT id FROM tree);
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
END $$;
