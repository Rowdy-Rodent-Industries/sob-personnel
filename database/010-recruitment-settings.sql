-- Keep the existing configured URL and recruitment permissions.
-- Narrow the existing config action to verified global administrators only.
-- Abort rather than replacing a changed or unexpected function body.
BEGIN;
DO $migration$
DECLARE
  definition text;
  old_guard constant text := 'IF NOT command THEN RAISE EXCEPTION ''Command access required''; END IF;';
  new_guard constant text := 'IF NOT admin THEN RAISE EXCEPTION ''Administrator access required'' USING ERRCODE=''42501''; END IF;';
  config_pos integer;
  guard_pos integer;
BEGIN
  SELECT pg_get_functiondef('sob_private.recruitment(text,jsonb)'::regprocedure) INTO STRICT definition;
  config_pos := strpos(definition, 'IF p_action=''config'' THEN');
  IF config_pos = 0 THEN RAISE EXCEPTION 'Expected recruitment config action missing'; END IF;
  guard_pos := strpos(substr(definition,config_pos),old_guard);
  IF guard_pos = 0 THEN
    IF strpos(substr(definition,config_pos,250),new_guard)>0 THEN RETURN; END IF;
    RAISE EXCEPTION 'Expected recruitment config guard missing';
  END IF;
  IF guard_pos > 80 THEN RAISE EXCEPTION 'Unexpected recruitment config guard position'; END IF;
  EXECUTE overlay(definition placing new_guard from config_pos+guard_pos-1 for length(old_guard));
END
$migration$;
COMMIT;
