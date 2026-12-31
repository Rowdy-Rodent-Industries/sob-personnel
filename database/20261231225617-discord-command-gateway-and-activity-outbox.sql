-- Discord interaction gateway. Only the trusted, signature-verifying Edge Function
-- calls this service-role-only wrapper. Normal website RPC permissions are unchanged.
CREATE TABLE sob_private.discord_interactions (
 interaction_id text PRIMARY KEY CHECK (interaction_id ~ '^[0-9]{17,20}$'),
 actor_id uuid NOT NULL, command text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE sob_private.discord_outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 title text NOT NULL, body text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease uuid, leased_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 delivered_at timestamptz
);
ALTER TABLE sob_private.discord_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sob_private.discord_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sob_private.discord_interactions,sob_private.discord_outbox FROM PUBLIC,anon,authenticated;
CREATE INDEX discord_outbox_pending ON sob_private.discord_outbox(available_at,id) WHERE delivered_at IS NULL;

-- No backfill and no sensitive details: posts contain only event type, member
-- name/Clone ID (when relevant), catalog label, and operation date.
CREATE FUNCTION sob_private.discord_audit_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE heading text; msg text; pid uuid; member_label text; item text; old_rank text; new_rank text; old_billet text; new_billet text; day_label text;
BEGIN
 IF NEW.action IN ('training.record','training.correct','assessment.record','assessment.correct') THEN
   pid:=(NEW.after_value->>'personnel_id')::uuid;
   IF NEW.action LIKE 'training.%' THEN
     heading:='Training logged'; SELECT name INTO item FROM public.sob_training_catalog WHERE id=NEW.after_value->>'catalog_id';
   ELSE
     SELECT name,kind||' logged' INTO item,heading FROM public.sob_assessment_catalog WHERE id=NEW.after_value->>'catalog_id';
   END IF;
   IF NEW.action LIKE '%.correct' THEN heading:=coalesce(heading,'Record')||' · correction'; END IF;
   msg:=coalesce(item,'Qualification')||' · '||coalesce(NEW.after_value->>'result','Recorded')||' · '||coalesce(NEW.after_value->>'date','');
 ELSIF NEW.action IN ('personnel.edit','personnel.scoped_edit') THEN
   pid:=NEW.target_id::uuid;
   IF NEW.before_value->>'rank_id' IS DISTINCT FROM NEW.after_value->>'rank_id' THEN
     SELECT name INTO old_rank FROM public.sob_ranks WHERE id=NEW.before_value->>'rank_id';
     SELECT name INTO new_rank FROM public.sob_ranks WHERE id=NEW.after_value->>'rank_id';
     SELECT p.name||' · '||p.personnel_number INTO member_label FROM public.sob_personnel p WHERE p.id=pid;
     INSERT INTO sob_private.discord_outbox(title,body) VALUES('Rank updated',coalesce(member_label,'Member')||' · '||coalesce(old_rank,'Unknown')||' → '||coalesce(new_rank,'Unknown'));
   END IF;
   IF NEW.before_value->>'billet_slot_id' IS DISTINCT FROM NEW.after_value->>'billet_slot_id' THEN
     heading:='Billet updated';
     SELECT e.name||' · '||s.title INTO old_billet FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=NEW.before_value->>'billet_slot_id';
     SELECT e.name||' · '||s.title INTO new_billet FROM public.sob_billet_slots s JOIN public.sob_elements e ON e.id=s.element_id WHERE s.id=NEW.after_value->>'billet_slot_id';
     msg:=coalesce(old_billet,'Unbilleted')||' → '||coalesce(new_billet,'Unbilleted');
   ELSE RETURN NEW; END IF;
 ELSIF NEW.action IN ('attendance.bulk','attendance.official','attendance.report','attendance.review') THEN
   heading:=CASE NEW.action WHEN 'attendance.report' THEN 'Attendance report submitted' WHEN 'attendance.review' THEN 'Attendance report reviewed' ELSE 'Attendance submitted' END;
   SELECT o.operation_date::text||' · '||coalesce(e.name,'Operation') INTO day_label FROM public.sob_operations o LEFT JOIN public.sob_elements e ON e.id=o.scheduled_company_id WHERE o.id=NEW.target_id::uuid;
   msg:=coalesce(day_label,'Operation')||' · Review the roster in the personnel portal.';
 ELSIF NEW.action='reserve.requested' THEN
   heading:='Reserve request submitted';
   SELECT personnel_id INTO pid FROM sob_private.reserve_requests WHERE id=NEW.target_id::uuid;
   msg:='Awaiting administrator review in the personnel portal.';
 ELSIF NEW.action='application.submitted' THEN
   heading:='Application submitted';
   SELECT kind INTO item FROM public.sob_applications WHERE id=NEW.target_id::uuid;
   msg:=coalesce(item,'Member')||' application · Awaiting review in Recruitment.';
 ELSE RETURN NEW; END IF;
 IF pid IS NOT NULL THEN
   SELECT p.name||' · '||p.personnel_number INTO member_label FROM public.sob_personnel p WHERE p.id=pid;
 END IF;
 INSERT INTO sob_private.discord_outbox(title,body)VALUES(coalesce(heading,'Record logged'),concat_ws(' | ',member_label,msg));
 RETURN NEW;
END $$;
CREATE FUNCTION sob_private.discord_award_notice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member_label text;
BEGIN
 SELECT name||' · '||personnel_number INTO member_label FROM public.sob_personnel WHERE id=NEW.personnel_id;
 INSERT INTO sob_private.discord_outbox(title,body) VALUES(CASE NEW.action WHEN 'Issued' THEN 'Award granted' ELSE 'Award updated' END,concat_ws(' | ',member_label,NEW.award_name_snapshot,NEW.action));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sob_private.discord_audit_notice(),sob_private.discord_award_notice() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER sob_discord_audit_notice AFTER INSERT ON public.sob_audit_log FOR EACH ROW EXECUTE FUNCTION sob_private.discord_audit_notice();
CREATE TRIGGER sob_discord_award_notice AFTER INSERT ON public.sob_award_activity FOR EACH ROW EXECUTE FUNCTION sob_private.discord_award_notice();

CREATE FUNCTION sob_private.discord_bot(p_action text,p_data jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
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
   RETURN jsonb_build_object('lease',lease_id,'items',(WITH selected AS (
     SELECT id FROM sob_private.discord_outbox WHERE delivered_at IS NULL AND available_at<=now()
       AND (leased_until IS NULL OR leased_until<now()) ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
   ), claimed AS (
     UPDATE sob_private.discord_outbox o SET lease=lease_id,leased_until=now()+interval '2 minutes',attempts=attempts+1
     FROM selected s WHERE o.id=s.id RETURNING o.id,o.title,o.body,o.created_at
   ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'body',body,'created_at',created_at) ORDER BY id),'[]'::jsonb) FROM claimed));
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
CREATE FUNCTION public.sob_discord_bot(p_action text,p_data jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE sql SET search_path='' AS $$ SELECT sob_private.discord_bot(p_action,p_data); $$;
REVOKE ALL ON FUNCTION sob_private.discord_bot(text,jsonb),public.sob_discord_bot(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA sob_private TO service_role;
GRANT EXECUTE ON FUNCTION sob_private.discord_bot(text,jsonb),public.sob_discord_bot(text,jsonb) TO service_role;
