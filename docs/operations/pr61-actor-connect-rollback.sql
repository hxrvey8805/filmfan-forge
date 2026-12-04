-- Rollback snapshot for PR #61 (d32aea7b0f1c88c6ae9b2f66a913a6a3a78602b6)
-- Captured pre-migration from live database (public.claim_cinegeek_win(uuid,uuid,jsonb,uuid))
-- OID: 205725
-- Owner: postgres
-- Security Definer: true
-- Config (search_path): {search_path=public}
-- ACL: {postgres=X/postgres,service_role=X/postgres}
-- prosrc MD5: 032c9ed867d01e8ed3c8f92e2ea77fb1

CREATE OR REPLACE FUNCTION public.claim_cinegeek_win(p_user uuid, p_game uuid, p_proof jsonb, p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g public.cinegeek_games;
BEGIN
  PERFORM public.cinegeek_lock_wallet(p_user);
  SELECT * INTO g FROM public.cinegeek_games WHERE id=p_game AND user_id=p_user FOR UPDATE;
  IF NOT FOUND OR p_token IS NULL OR jsonb_typeof(p_proof) IS DISTINCT FROM 'array' OR jsonb_array_length(p_proof) NOT BETWEEN 3 AND 21 THEN RAISE EXCEPTION 'Invalid game'; END IF;
  IF g.proof IS NOT NULL AND g.proof IS DISTINCT FROM p_proof THEN RAISE EXCEPTION 'Submitted path cannot change'; END IF;
  IF g.status='won' OR (g.status='lost' AND NOT coalesce((
    g.verification_version=1 AND g.proof IS NOT NULL AND g.submitted_at BETWEEN g.started_at AND g.expires_at
  ),false)) THEN RETURN to_jsonb(g)-'verification_token'; END IF;
  IF g.status='playing' AND now()>g.expires_at THEN RAISE EXCEPTION 'Game has ended'; END IF;
  IF g.status='verifying' AND g.verification_until>now() THEN RAISE EXCEPTION 'Checking your win'; END IF;
  UPDATE public.cinegeek_games SET status='verifying',proof=p_proof,submitted_at=coalesce(submitted_at,now()),
    verification_token=p_token,verification_until=now()+interval '45 seconds' WHERE id=g.id RETURNING * INTO g;
  RETURN to_jsonb(g)-'verification_token';
END;
$function$;

ALTER FUNCTION public.claim_cinegeek_win(uuid, uuid, jsonb, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_cinegeek_win(uuid, uuid, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_cinegeek_win(uuid, uuid, jsonb, uuid) TO service_role;