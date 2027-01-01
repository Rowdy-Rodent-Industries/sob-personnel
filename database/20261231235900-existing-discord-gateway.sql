-- Apply only after the original Discord gateway migrations.
-- No role changes are attempted by SQL; return minimal verified metadata only
-- after the existing authorizing RPC has committed its write.
CREATE OR REPLACE FUNCTION public.sob_discord_gateway(p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; sync jsonb; cmd text:=p_data->>'command';
BEGIN
 IF p_action NOT IN ('choices','execute') THEN RAISE EXCEPTION 'Unsupported command'; END IF;
 r:=sob_private.discord_bot(p_action,p_data);
 IF p_action<>'execute' OR NOT coalesce((r->>'saved')::boolean,false)
    OR coalesce((r->>'duplicate')::boolean,false) THEN RETURN r; END IF;
 IF cmd='promote' OR (cmd='training' AND coalesce(p_data->>'result','Passed')='Passed') THEN
   SELECT jsonb_build_object('discord_id',a.discord_user_id,'rank',rk.name,
     'training_id',CASE WHEN cmd='training' THEN p_data->>'catalog' END,
     'training_name',CASE WHEN cmd='training' THEN c.name END,
     'earned_training_names',(SELECT coalesce(jsonb_agg(t.name),'[]'::jsonb)
       FROM public.sob_personnel_training q JOIN public.sob_training_catalog t ON t.id=q.training_id WHERE q.personnel_id=p.id))
   INTO sync
   FROM public.sob_personnel p
   JOIN public.sob_ranks rk ON rk.id=p.rank_id
   LEFT JOIN public.sob_discord_accounts a ON a.personnel_id=p.id AND a.auth_user_id IS NOT NULL
     AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=a.auth_user_id AND i.provider='discord' AND i.provider_id=a.discord_user_id)
   LEFT JOIN public.sob_training_catalog c ON c.id=p_data->>'catalog'
   WHERE p.personnel_number=p_data->>'member';
   RETURN r||jsonb_build_object('role_sync',sync);
 END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.sob_discord_gateway(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sob_discord_gateway(text,jsonb) TO service_role;
