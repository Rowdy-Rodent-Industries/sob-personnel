-- Membership movement for verified leadership dashboard scopes.
BEGIN;
CREATE OR REPLACE FUNCTION sob_private.monthly_personnel_growth(p_today date,p_wide boolean,p_selected text[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path=''
AS $body$
  WITH bounds AS (
    SELECT date_trunc('month',p_today)::date AS start_on,p_today AS end_on
  ), transitions AS (
    -- Initial enlistments use the personnel join date, including imported
    -- members without a service history. Historical billet, not current billet.
    SELECT p.joined_on AS effective_on,'joined' AS kind,h.new_value->>'billet_slot_id' AS slot
    FROM public.sob_personnel p LEFT JOIN LATERAL (
      SELECT sh.new_value FROM public.sob_service_history sh
      WHERE sh.personnel_id=p.id AND sh.event_type='Enlistment'
      ORDER BY sh.effective_on,sh.recorded_at LIMIT 1
    ) h ON true
    UNION ALL
    SELECT h.effective_on,'returned',h.new_value->>'billet_slot_id'
      FROM public.sob_service_history h WHERE h.event_type='Reinstated'
    UNION ALL
    SELECT h.effective_on,'left',h.previous_value->>'billet_slot_id'
      FROM public.sob_service_history h WHERE h.event_type='Archived'
    UNION ALL
    -- Older archived records may not yet have a service history event.
    SELECT (p.archived_at AT TIME ZONE 'America/New_York')::date,'left',NULL::text
      FROM public.sob_personnel p WHERE p.status IN ('Discharged','Retired')
        AND p.archived_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM public.sob_service_history h WHERE h.personnel_id=p.id AND h.event_type='Archived')
  ), totals AS (
    SELECT count(*) FILTER(WHERE t.kind='joined') AS joined,
      count(*) FILTER(WHERE t.kind='returned') AS returned,
      count(*) FILTER(WHERE t.kind='left') AS departed
    FROM transitions t CROSS JOIN bounds b LEFT JOIN public.sob_billet_slots s ON s.id=t.slot
    WHERE t.effective_on BETWEEN b.start_on AND b.end_on
      AND (p_wide OR s.element_id=ANY(p_selected))
  )
  SELECT jsonb_build_object('month',b.start_on,'wide',p_wide,'joined',t.joined,
    'returned',t.returned,'left',t.departed,'net',t.joined+t.returned-t.departed)
  FROM bounds b CROSS JOIN totals t
$body$;
REVOKE ALL ON FUNCTION sob_private.monthly_personnel_growth(date,boolean,text[]) FROM public,anon,authenticated;
DO $patch$
DECLARE definition text; marker constant text := ') INTO output;';
BEGIN
  SELECT pg_get_functiondef('sob_private.command_portal(text,jsonb)'::regprocedure) INTO STRICT definition;
  IF strpos(definition,'sob_private.monthly_personnel_growth(')=0 THEN
    IF strpos(definition,marker)=0 OR length(definition)-length(replace(definition,marker,''))<>length(marker) THEN RAISE EXCEPTION 'Unexpected command dashboard version'; END IF;
    EXECUTE replace(definition,marker,', ''monthly_growth'',sob_private.monthly_personnel_growth(today,wide,selected)'||marker);
  END IF;
END
$patch$;
COMMIT;
