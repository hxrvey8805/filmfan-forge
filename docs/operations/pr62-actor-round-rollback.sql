-- PR62 live pre-migration rollback snapshot; not executed.
-- Source: read-only pg_get_functiondef and pg_proc, 2026-12-04.
-- Owner: postgres
-- ACL: {postgres=X/postgres,authenticated=X/postgres}
-- SECURITY DEFINER: true
-- proconfig: [search_path=public]
-- provolatile: v; proisstrict: false; proparallel: u
-- prosrc MD5: 6cfec9e549a8a34711e04f0fb54df8c7
-- Restoring this definition with CREATE OR REPLACE preserves existing owner/ACL.
CREATE OR REPLACE FUNCTION public.start_cinegeek_game(p_game uuid, p_start integer, p_target integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE u uuid:=auth.uid(); old public.cinegeek_games;
BEGIN
  PERFORM public.cinegeek_lock_wallet(u);
  IF p_game IS NULL OR p_start IS NULL OR p_target IS NULL THEN RAISE EXCEPTION 'Invalid game'; END IF;
  SELECT * INTO old FROM public.cinegeek_games WHERE id=p_game;
  IF FOUND THEN
    IF old.user_id<>u OR old.start_actor<>p_start OR old.target_actor<>p_target THEN RAISE EXCEPTION 'Game already used'; END IF;
    RETURN to_jsonb(old)-'proof'-'verification_token';
  END IF;
  IF EXISTS(SELECT 1 FROM public.cinegeek_games WHERE user_id=u AND status='playing' AND expires_at>now()) THEN RAISE EXCEPTION 'Finish your current game first'; END IF;
  IF public.cinegeek_plan(u)='free' AND EXISTS(SELECT 1 FROM public.cinegeek_games WHERE user_id=u
    AND started_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'Your free game is used for today'; END IF;
  INSERT INTO public.cinegeek_games(id,user_id,start_actor,target_actor) VALUES(p_game,u,p_start,p_target) RETURNING * INTO old;
  RETURN to_jsonb(old)-'proof'-'verification_token';
END;
$function$;
