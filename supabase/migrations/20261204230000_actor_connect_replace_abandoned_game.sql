-- Starting an allowed new round supersedes abandoned playing rounds atomically.
-- Preserve the live function's authentication, quota, idempotency and ACLs.
DO $$
DECLARE definition text;
  old_guard constant text := $guard$IF EXISTS(SELECT 1 FROM public.cinegeek_games WHERE user_id=u AND status='playing' AND expires_at>now()) THEN RAISE EXCEPTION 'Finish your current game first'; END IF;$guard$;
  replacement constant text := $replacement$UPDATE public.cinegeek_games SET status='lost'
    WHERE user_id=u AND status='playing';$replacement$;
BEGIN
  SELECT pg_get_functiondef('public.start_cinegeek_game(uuid,integer,integer)'::regprocedure) INTO definition;
  IF strpos(definition, old_guard) = 0 THEN
    RAISE EXCEPTION 'Expected Actor Connect active-game guard not found; inspect the live function before applying';
  END IF;
  EXECUTE replace(definition, old_guard, replacement);
END;
$$;
