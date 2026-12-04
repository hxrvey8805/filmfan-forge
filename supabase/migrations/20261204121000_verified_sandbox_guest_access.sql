-- Verified Sandbox purchases work for ordinary TestFlight/App Review guests.
-- Does not enable either sales policy or change any budget/cap.
BEGIN;
CREATE OR REPLACE FUNCTION public.apple_review_can_deliver(p_user uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT coalesce((SELECT enabled FROM apple_review_policy WHERE id),false)
    AND EXISTS(SELECT 1 FROM auth.users WHERE id=p_user)
    AND NOT EXISTS(SELECT 1 FROM companion_pro_entitlements WHERE user_id=p_user)
    AND NOT EXISTS(SELECT 1 FROM cinegeek_private_monthly_grants WHERE user_id=p_user);
$$;
CREATE OR REPLACE FUNCTION public.active_companion_entitlement(p_user_id uuid)
RETURNS TABLE(user_id uuid,plan text,anchor timestamptz,valid_until timestamptz,grant_source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  WITH test_grant AS (
    SELECT g.user_id,g.plan,g.starts_at AS anchor,coalesce(g.expires_at,'infinity'::timestamptz) AS valid_until,
      'private_test_override'::text AS grant_source
    FROM public.cinegeek_private_test_grants g
    WHERE g.user_id=p_user_id AND NOT g.revoked AND g.starts_at<=now()
      AND (g.expires_at IS NULL OR g.expires_at>now())
  )
  SELECT * FROM test_grant
  UNION ALL
  SELECT e.user_id,e.plan,e.anchor,e.valid_until,'verified_purchase'::text
    FROM public.companion_pro_entitlements e
    WHERE e.user_id=p_user_id AND NOT e.revoked AND e.anchor<=now() AND e.valid_until>now()
      AND NOT EXISTS(SELECT 1 FROM test_grant)
  UNION ALL
  SELECT g.user_id,'monthly'::text,g.starts_at,g.expires_at,'private_test'::text
    FROM public.cinegeek_private_monthly_grants g
    WHERE g.user_id=p_user_id AND NOT g.revoked AND g.starts_at<=now() AND g.expires_at>now()
      AND NOT EXISTS(SELECT 1 FROM test_grant)
      -- Preserve the older grant's refund/expiry guard for ordinary accounts.
      AND NOT EXISTS(SELECT 1 FROM public.companion_pro_entitlements e WHERE e.user_id=p_user_id)
  UNION ALL
  SELECT r.user_id,r.plan,r.anchor,r.valid_until,'verified_sandbox_review'::text
    FROM public.apple_review_entitlements r
    WHERE r.user_id=p_user_id AND public.apple_review_can_deliver(p_user_id)
      AND NOT r.revoked AND r.anchor<=now() AND r.valid_until>now()
      AND NOT EXISTS(SELECT 1 FROM test_grant);
$$;
COMMIT;
