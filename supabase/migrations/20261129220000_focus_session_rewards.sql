BEGIN;
-- Reward elapsed Focus time, not a claim that a streaming video was watched.
CREATE TABLE public.cinegeek_focus_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK(media_type IN ('movie','tv')),
  title_id integer NOT NULL CHECK(title_id>0),
  season integer NOT NULL,
  episode integer NOT NULL,
  runtime_minutes integer CHECK(runtime_minutes>0 AND runtime_minutes<=1440),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','early','cancelled')),
  eligible boolean NOT NULL,
  awarded integer NOT NULL DEFAULT 0 CHECK(awarded>=0),
  CHECK((media_type='movie' AND season=0 AND episode=0) OR (media_type='tv' AND season>=0 AND episode>0)),
  CHECK(awarded=0 OR (status='completed' AND awarded=runtime_minutes))
);
CREATE UNIQUE INDEX cinegeek_one_active_focus ON public.cinegeek_focus_sessions(user_id) WHERE status='active';
CREATE INDEX cinegeek_focus_repeat ON public.cinegeek_focus_sessions(user_id,media_type,title_id,season,episode,ended_at);
ALTER TABLE public.cinegeek_focus_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cinegeek_focus_sessions FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.start_cinegeek_focus(p_user uuid,p_session uuid,p_media text,p_title integer,p_season integer,p_episode integer,p_runtime integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.cinegeek_focus_sessions; eligible boolean; stamp timestamptz;
BEGIN
  PERFORM public.cinegeek_lock_wallet(p_user);
  IF p_session IS NULL THEN RAISE EXCEPTION 'Session required'; END IF;
  SELECT * INTO s FROM public.cinegeek_focus_sessions WHERE id=p_session;
  IF FOUND THEN
    IF s.user_id<>p_user OR s.media_type IS DISTINCT FROM p_media OR s.title_id IS DISTINCT FROM p_title
      OR s.season IS DISTINCT FROM p_season OR s.episode IS DISTINCT FROM p_episode THEN RAISE EXCEPTION 'Session already used'; END IF;
    RETURN to_jsonb(s)-'user_id';
  END IF;
  stamp:=clock_timestamp();
  eligible:=p_runtime IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cinegeek_focus_sessions
    WHERE user_id=p_user AND media_type=p_media AND title_id=p_title AND season=p_season AND episode=p_episode
      AND awarded>0 AND ended_at>stamp-interval '24 hours');
  -- A new device/session abandons the old timer; it never auto-claims XP.
  UPDATE public.cinegeek_focus_sessions SET status='cancelled',ended_at=stamp WHERE user_id=p_user AND status='active';
  INSERT INTO public.cinegeek_focus_sessions(id,user_id,media_type,title_id,season,episode,runtime_minutes,started_at,eligible)
    VALUES(p_session,p_user,p_media,p_title,p_season,p_episode,p_runtime,stamp,eligible) RETURNING * INTO s;
  RETURN to_jsonb(s)-'user_id';
END; $$;

CREATE FUNCTION public.end_cinegeek_focus(p_session uuid,p_cancel boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE u uuid:=auth.uid(); s public.cinegeek_focus_sessions; stamp timestamptz; award integer:=0;
BEGIN
  PERFORM public.cinegeek_lock_wallet(u);
  SELECT * INTO s FROM public.cinegeek_focus_sessions WHERE id=p_session AND user_id=u FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Focus session unavailable'; END IF;
  IF s.status<>'active' THEN RETURN to_jsonb(s)-'user_id'; END IF;
  stamp:=clock_timestamp();
  IF NOT coalesce(p_cancel,true) AND s.runtime_minutes IS NOT NULL AND stamp>=s.started_at+make_interval(mins=>s.runtime_minutes) THEN
    IF s.eligible AND NOT EXISTS(SELECT 1 FROM public.cinegeek_focus_sessions
      WHERE user_id=u AND media_type=s.media_type AND title_id=s.title_id AND season=s.season AND episode=s.episode
        AND awarded>0 AND ended_at>stamp-interval '24 hours') THEN award:=s.runtime_minutes; END IF;
    UPDATE public.cinegeek_focus_sessions SET status='completed',ended_at=stamp,awarded=award WHERE id=s.id RETURNING * INTO s;
  ELSE
    UPDATE public.cinegeek_focus_sessions SET status=CASE WHEN coalesce(p_cancel,true) THEN 'cancelled' ELSE 'early' END,
      ended_at=stamp WHERE id=s.id RETURNING * INTO s;
  END IF;
  IF award>0 THEN
    -- Focus rewards are separate from the unchanged 225 XP arcade/spin cap.
    UPDATE public.cinegeek_xp SET available=available+award,lifetime=lifetime+award WHERE user_id=u;
    INSERT INTO public.cinegeek_xp_events(id,user_id,kind,amount,details)
      VALUES(s.id,u,'focus',award,jsonb_build_object('titleId',s.title_id,'mediaType',s.media_type,'season',s.season,'episode',s.episode,'runtimeMinutes',s.runtime_minutes));
  END IF;
  RETURN to_jsonb(s)-'user_id';
END; $$;
REVOKE ALL ON FUNCTION public.start_cinegeek_focus(uuid,uuid,text,integer,integer,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_cinegeek_focus(uuid,uuid,text,integer,integer,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.end_cinegeek_focus(uuid,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.end_cinegeek_focus(uuid,boolean) TO authenticated;
COMMIT;
