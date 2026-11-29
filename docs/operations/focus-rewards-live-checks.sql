-- Disposable fixtures in an exception subtransaction: all mutations roll back.
CREATE OR REPLACE FUNCTION pg_temp.verify_cinegeek_focus() RETURNS jsonb LANGUAGE plpgsql AS $check$
#variable_conflict use_variable
DECLARE u uuid:=gen_random_uuid(); other_u uuid:=gen_random_uuid(); id uuid:=gen_random_uuid(); next_id uuid; r jsonb; replay jsonb;
BEGIN
 BEGIN
  INSERT INTO auth.users(id) VALUES(u),(other_u);
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  SET LOCAL ROLE service_role;
  r:=public.start_cinegeek_focus(u,id,'movie',98,0,0,90);
  RESET ROLE;
  UPDATE public.cinegeek_focus_sessions SET started_at=clock_timestamp()-interval '110 minutes' WHERE cinegeek_focus_sessions.id=id;
  SET LOCAL ROLE authenticated;
  r:=public.end_cinegeek_focus(id,false);replay:=public.end_cinegeek_focus(id,false);
  IF r IS DISTINCT FROM replay OR (r->>'awarded')::int<>90 THEN RAISE EXCEPTION 'FAIL fixed reward / replay';END IF;
  RESET ROLE;
  IF (SELECT available FROM public.cinegeek_xp WHERE user_id=u)<>90 OR (SELECT count(*) FROM public.cinegeek_xp_events WHERE user_id=u)<>1 THEN RAISE EXCEPTION 'FAIL wallet / receipt';END IF;
  next_id:=gen_random_uuid();PERFORM public.start_cinegeek_focus(u,next_id,'movie',98,0,0,90);
  IF (SELECT eligible FROM public.cinegeek_focus_sessions WHERE id=next_id) THEN RAISE EXCEPTION 'FAIL repeat cooldown';END IF;
  id:=gen_random_uuid();PERFORM public.start_cinegeek_focus(u,id,'tv',1399,1,1,60);
  IF (SELECT count(*) FROM public.cinegeek_focus_sessions WHERE user_id=u AND status='active')<>1 THEN RAISE EXCEPTION 'FAIL one active session';END IF;
  SET LOCAL ROLE authenticated;r:=public.end_cinegeek_focus(id,false);RESET ROLE;
  IF r->>'status'<>'early' OR (r->>'awarded')::int<>0 THEN RAISE EXCEPTION 'FAIL early ending';END IF;
  UPDATE public.cinegeek_focus_sessions SET started_at=clock_timestamp()-interval '2 hours' WHERE cinegeek_focus_sessions.id=id;
  SET LOCAL ROLE authenticated;replay:=public.end_cinegeek_focus(id,false);RESET ROLE;
  IF replay->>'status'<>'early' OR (replay->>'awarded')::int<>0 THEN RAISE EXCEPTION 'FAIL early replay';END IF;
  id:=gen_random_uuid();r:=public.start_cinegeek_focus(u,id,'tv',1399,1,2,NULL);
  IF (r->>'eligible')::boolean THEN RAISE EXCEPTION 'FAIL unknown runtime';END IF;
  IF has_table_privilege('authenticated','public.cinegeek_focus_sessions','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.start_cinegeek_focus(uuid,uuid,text,integer,integer,integer,integer)','EXECUTE')
    OR has_function_privilege('anon','public.end_cinegeek_focus(uuid,boolean)','EXECUTE') THEN RAISE EXCEPTION 'FAIL permissions';END IF;
  RAISE EXCEPTION USING ERRCODE='ZC044',MESSAGE='Rollback Focus fixtures';
 EXCEPTION WHEN SQLSTATE 'ZC044' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE auth.users.id IN(u,other_u)) THEN RAISE EXCEPTION 'FAIL fixtures remained';END IF;
 RETURN jsonb_build_object('passed',true,'fixtures_rolled_back',true,'fixed_runtime_reward',true,'idempotency',true,'cooldown_24h',true,'one_active_session',true,'early_forfeit',true,'unknown_runtime_timer_only',true,'permissions',true);
END $check$;
SELECT pg_temp.verify_cinegeek_focus() AS receipt;
