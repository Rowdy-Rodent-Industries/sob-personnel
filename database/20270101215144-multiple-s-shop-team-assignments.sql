-- Allow each member to hold multiple independent team assignments within a shop.
-- Existing rows and titles are preserved, and distinct department staff titles remain possible.
ALTER TABLE public.sob_shop_memberships ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.sob_shop_memberships DROP CONSTRAINT sob_shop_memberships_pkey;
ALTER TABLE public.sob_shop_memberships ADD CONSTRAINT sob_shop_memberships_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX sob_shop_memberships_team_key ON public.sob_shop_memberships(personnel_id,shop_id,team_id) WHERE team_id IS NOT NULL;
CREATE UNIQUE INDEX sob_shop_memberships_staff_key ON public.sob_shop_memberships(personnel_id,shop_id,title) NULLS NOT DISTINCT WHERE team_id IS NULL;
CREATE INDEX sob_shop_memberships_personnel_idx ON public.sob_shop_memberships(personnel_id);
CREATE INDEX sob_shop_memberships_shop_team_idx ON public.sob_shop_memberships(shop_id,team_id);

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
