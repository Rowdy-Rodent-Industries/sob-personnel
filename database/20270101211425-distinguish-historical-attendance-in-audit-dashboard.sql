-- Do not treat reported historical imports as missing current paperwork.
CREATE OR REPLACE FUNCTION sob_private.paperwork_audit_overview(p_data jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH args AS (
  SELECT (now() AT TIME ZONE 'America/New_York')::date AS today,
   lower(left(btrim(coalesce(p_data->>'search','')),100)) AS term,
   least(10000,greatest(0,coalesce((p_data->>'offset')::int,0))) AS page_offset
 ), rosters AS (
  SELECT o.id,o.operation_date,coalesce(e.name,'Unassigned / historical') AS company,o.state,
   count(a.personnel_id) AS roster_size,
   count(a.personnel_id) FILTER(WHERE a.source='Historical attendance CSV (reported)') AS historical_rows,
   count(a.personnel_id) FILTER(WHERE a.source='Historical attendance CSV (reported)' AND a.attendance<>'Pending' AND a.submitted_at IS NULL) AS historical_unverified,
   count(a.personnel_id) FILTER(WHERE a.attendance='Pending' OR (a.submitted_at IS NULL AND a.source<>'Historical attendance CSV (reported)')) AS pending
  FROM public.sob_operations o LEFT JOIN public.sob_elements e ON e.id=o.scheduled_company_id
  LEFT JOIN public.sob_attendance a ON a.operation_id=o.id CROSS JOIN args
  WHERE NOT o.cancelled AND o.operation_date<=args.today
  GROUP BY o.id,e.name
 ), incomplete AS (
  SELECT p.id,p.name,p.personnel_number AS number,p.status,
   concat_ws(', ',CASE WHEN p.rank_id IS NULL THEN 'Rank' END,CASE WHEN p.joined_on IS NULL THEN 'Join date' END) AS missing
  FROM public.sob_personnel p WHERE p.status NOT IN ('Discharged','Retired') AND (p.rank_id IS NULL OR p.joined_on IS NULL)
 ), queues AS (
  SELECT 'Application' AS type,coalesce(a.desired_name,'Unknown') AS name,a.kind AS detail,a.submitted_at AS submitted
  FROM public.sob_applications a WHERE a.state='Pending' AND a.submitted_at IS NOT NULL
  UNION ALL SELECT 'Reserve request',p.name,'Pending',r.requested_at FROM sob_private.reserve_requests r JOIN public.sob_personnel p ON p.id=r.personnel_id WHERE r.state='Pending'
 ), records AS (
  SELECT 'Training' AS type,r.id,r.personnel_id,r.training_name_snapshot AS name,r.result,r.completed_on AS date,r.notes,r.recorded_by,r.recorded_at
  FROM public.sob_training_results r
  UNION ALL SELECT 'FTX / Exam',r.id,r.personnel_id,r.assessment_name_snapshot,r.result,r.completed_on,r.notes,r.recorded_by,r.recorded_at FROM public.sob_assessment_results r
  UNION ALL SELECT 'Award',r.id,r.personnel_id,r.award_name_snapshot,r.action,r.effective_on,r.citation,r.recorded_by,r.recorded_at FROM public.sob_award_activity r
 ), record_rows AS (
  SELECT r.type,r.id,p.name AS member,r.name,r.result,r.date,r.notes,r.recorded_at,coalesce(recorder.name,'Imported / unknown') AS recorder
  FROM records r JOIN public.sob_personnel p ON p.id=r.personnel_id
  LEFT JOIN public.sob_discord_accounts a ON a.id=r.recorded_by LEFT JOIN public.sob_personnel recorder ON recorder.id=a.personnel_id CROSS JOIN args
  WHERE args.term='' OR position(args.term IN lower(concat_ws(' ',r.type,p.name,p.personnel_number,r.name,r.result,recorder.name)))>0
 )
 SELECT jsonb_build_object(
  'counts',jsonb_build_object(
   'pending_attendance',(SELECT coalesce(sum(pending),0) FROM rosters),
   'historical_unverified',(SELECT coalesce(sum(historical_unverified),0) FROM rosters),
   'open_rosters',(SELECT count(*) FROM rosters WHERE (state='Draft' AND (roster_size=0 OR historical_rows<roster_size)) OR pending>0),
   'pending_reports',(SELECT count(*) FROM public.sob_attendance_reports WHERE state='Pending'),
   'applications',(SELECT count(*) FROM queues WHERE type='Application'),
   'reserves',(SELECT count(*) FROM queues WHERE type='Reserve request'),
   'incomplete_profiles',(SELECT count(*) FROM incomplete)),
  'rosters',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.operation_date DESC,z.company),'[]'::jsonb) FROM (SELECT * FROM rosters WHERE (state='Draft' AND (roster_size=0 OR historical_rows<roster_size)) OR pending>0 ORDER BY operation_date DESC,company LIMIT 50)z),
  'pending_attendance',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.operation_date DESC,z.name),'[]'::jsonb) FROM (
    SELECT o.operation_date,coalesce(e.name,'Unassigned / historical') AS company,p.name,coalesce(a.original_element_label,'—') AS element,a.attendance
    FROM public.sob_attendance a JOIN public.sob_operations o ON o.id=a.operation_id JOIN public.sob_personnel p ON p.id=a.personnel_id
    LEFT JOIN public.sob_elements e ON e.id=o.scheduled_company_id CROSS JOIN args
    WHERE NOT o.cancelled AND o.operation_date<=args.today AND (a.attendance='Pending' OR (a.submitted_at IS NULL AND a.source<>'Historical attendance CSV (reported)'))
    ORDER BY o.operation_date DESC,p.name LIMIT 100
  )z),
  'incomplete',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.name),'[]'::jsonb) FROM (SELECT * FROM incomplete ORDER BY name LIMIT 100)z),
  'queues',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.submitted),'[]'::jsonb) FROM (SELECT * FROM queues ORDER BY submitted LIMIT 100)z),
  'records',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.recorded_at DESC,z.id DESC),'[]'::jsonb) FROM (SELECT * FROM record_rows ORDER BY recorded_at DESC,id DESC LIMIT 50 OFFSET (SELECT page_offset FROM args))z),
  'record_count',(SELECT count(*) FROM record_rows),
  'audit',(SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.recorded_at DESC,z.id DESC),'[]'::jsonb) FROM (
    SELECT l.id,l.recorded_at,l.action,l.target_type,coalesce(p.name,'Automation / unknown') AS actor
    FROM public.sob_audit_log l LEFT JOIN public.sob_discord_accounts a ON a.id=l.actor_account_id LEFT JOIN public.sob_personnel p ON p.id=a.personnel_id CROSS JOIN args
    WHERE l.target_type IN ('application','element','operation','personnel','role_grant','shop_team','training_result','assessment_result','award','reserve_request','attendance_report')
      AND l.action NOT ILIKE 'disciplinary%' AND l.action NOT ILIKE 'da.%'
      AND (args.term='' OR position(args.term IN lower(concat_ws(' ',l.action,l.target_type,p.name)))>0)
    ORDER BY l.recorded_at DESC,l.id DESC LIMIT 50
  )z)
 );
$$;
