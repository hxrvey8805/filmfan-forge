-- PR55 pre-deployment rollback definitions captured read-only on 2026-12-04.
-- No rows, identities, credentials, receipts, or user content included.

-- active_companion_entitlement(uuid); captured definition MD5 c577031ab7d110c25d343813a55c1b4a
CREATE OR REPLACE FUNCTION public.active_companion_entitlement(p_user_id uuid)
 RETURNS TABLE(user_id uuid, plan text, anchor timestamp with time zone, valid_until timestamp with time zone, grant_source text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  SELECT r.user_id,r.plan,r.anchor,least(r.valid_until,t.expires_at),'verified_sandbox_review'::text
    FROM public.apple_review_entitlements r JOIN public.apple_review_testers t ON t.user_id=r.user_id
    WHERE r.user_id=p_user_id AND public.apple_review_can_deliver(p_user_id)
      AND NOT r.revoked AND r.anchor<=now() AND r.valid_until>now()
      AND NOT EXISTS(SELECT 1 FROM test_grant);
$function$

-- apple_production_deliver(uuid,jsonb,uuid); captured definition MD5 59d34578b824b78a8417a10888b368bb
CREATE OR REPLACE FUNCTION public.apple_production_deliver(p_user uuid, p_verified jsonb, p_notification uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t jsonb:=p_verified->'transaction'; tid text:=t->>'id'; oid text:=t->>'originalId'; product text:=t->>'productId';
  kind text; plan_name text; purchased timestamptz; anchor_time timestamptz; signed_time timestamptz;
  checked_time timestamptz; expiry timestamptz; revocation timestamptz; upgraded_value boolean;
  apple_status integer; owner_row public.apple_production_owners; old public.apple_production_transactions;
  latest public.apple_production_transactions; existing public.companion_pro_entitlements;
  changed boolean:=true; active boolean;
BEGIN
  IF NOT public.apple_production_can_deliver(p_user) THEN RAISE EXCEPTION 'Production delivery disabled or account unavailable'; END IF;
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t->>'environment' IS DISTINCT FROM 'Production'
    OR lower(t->>'accountToken') IS DISTINCT FROM p_user::text OR tid IS NULL OR oid IS NULL
    OR tid !~ '^[0-9]{1,30}$' OR oid !~ '^[0-9]{1,30}$'
    OR product IS NULL OR product NOT IN ('app.cinegeek.mobile.pro.monthly','app.cinegeek.mobile.pro.annual')
    OR jsonb_typeof(t->'upgraded') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(t->'purchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'originalPurchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'signedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_verified->'verifiedAt') IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'Invalid verified Production transaction'; END IF;
  kind:='subscription';
  purchased:=to_timestamp((t->>'purchasedAt')::numeric/1000);
  anchor_time:=to_timestamp((t->>'originalPurchasedAt')::numeric/1000);
  signed_time:=to_timestamp((t->>'signedAt')::numeric/1000);
  checked_time:=to_timestamp((p_verified->>'verifiedAt')::numeric/1000);
  expiry:=to_timestamp((t->>'expiresAt')::numeric/1000);
  revocation:=to_timestamp((t->>'revokedAt')::numeric/1000);
  upgraded_value:=(t->>'upgraded')::boolean;
  apple_status:=(p_verified->>'status')::integer;
  IF anchor_time<'1970-01-01' OR anchor_time>purchased OR purchased>now()+interval '1 minute'
    OR signed_time<purchased OR signed_time>now()+interval '1 minute'
    OR checked_time>now()+interval '1 minute' OR checked_time<now()-interval '10 minutes'
    OR revocation<'1970-01-01' OR revocation>now()+interval '1 minute'
    OR (kind='subscription' AND (expiry IS NULL OR expiry<=purchased OR apple_status IS NULL OR apple_status NOT BETWEEN 1 AND 5))
    THEN RAISE EXCEPTION 'Invalid Production dates or status'; END IF;

  -- One lineage can never move to another account, including concurrent claims.
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-production:'||oid,0));
  INSERT INTO apple_production_owners(original_id,user_id,account_token,kind) VALUES(oid,p_user,p_user,kind) ON CONFLICT DO NOTHING;
  SELECT * INTO owner_row FROM apple_production_owners WHERE original_id=oid;
  IF owner_row.user_id IS DISTINCT FROM p_user OR owner_row.account_token IS DISTINCT FROM p_user OR owner_row.kind<>kind
    THEN RAISE EXCEPTION 'Apple purchase belongs to another account'; END IF;
  INSERT INTO companion_usage_accounts(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM companion_usage_accounts WHERE user_id=p_user FOR UPDATE;
  IF p_notification IS NOT NULL THEN
    INSERT INTO apple_production_notifications(notification_id,original_id) VALUES(p_notification,oid) ON CONFLICT DO NOTHING;
    IF EXISTS(SELECT 1 FROM apple_production_notifications WHERE notification_id=p_notification AND original_id<>oid)
      THEN RAISE EXCEPTION 'Notification identity changed'; END IF;
  END IF;
  SELECT * INTO old FROM apple_production_transactions WHERE transaction_id=tid;
  IF FOUND THEN
    IF old.original_id<>oid OR old.product_id<>product OR old.purchased_at<>purchased OR old.original_purchased_at<>anchor_time
      THEN RAISE EXCEPTION 'Immutable Apple transaction changed'; END IF;
    IF signed_time<old.signed_at OR checked_time<old.reconciled_at THEN changed:=false;
    ELSIF signed_time=old.signed_at AND (old.revoked_at IS DISTINCT FROM revocation OR old.expires_at IS DISTINCT FROM expiry OR old.upgraded<>upgraded_value)
      THEN RAISE EXCEPTION 'Conflicting Apple signed snapshot';
    ELSIF signed_time=old.signed_at AND checked_time=old.reconciled_at AND old.subscription_status IS DISTINCT FROM apple_status
      THEN RAISE EXCEPTION 'Conflicting Apple status snapshot';
    END IF;
  END IF;
  IF changed THEN
    INSERT INTO apple_production_transactions(transaction_id,original_id,product_id,purchased_at,original_purchased_at,
      signed_at,reconciled_at,expires_at,revoked_at,upgraded,subscription_status)
    VALUES(tid,oid,product,purchased,anchor_time,signed_time,checked_time,expiry,revocation,upgraded_value,apple_status)
    ON CONFLICT(transaction_id) DO UPDATE SET signed_at=excluded.signed_at,reconciled_at=excluded.reconciled_at,
      expires_at=excluded.expires_at,revoked_at=excluded.revoked_at,upgraded=excluded.upgraded,
      subscription_status=excluded.subscription_status;
  END IF;
  IF kind='subscription' THEN
    -- Select the latest period of each lineage including revoked periods, then
    -- the newest purchase. Never resurrect an older period after a refund.
    SELECT x.* INTO latest FROM apple_production_transactions x JOIN apple_production_owners o ON o.original_id=x.original_id
      WHERE o.user_id=p_user AND o.kind='subscription'
      ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1;
    active:=latest.subscription_status=1 AND latest.revoked_at IS NULL AND NOT latest.upgraded AND latest.expires_at>now();
    plan_name:=CASE WHEN latest.product_id='app.cinegeek.mobile.pro.annual' THEN 'annual' ELSE 'monthly' END;
    SELECT * INTO existing FROM companion_pro_entitlements WHERE user_id=p_user;
    -- Preserve the allowance anchor across restore, renewal and plan/lineage
    -- changes. A switch must never provide a second set of 15 in that month.
    anchor_time:=coalesce(existing.anchor,(SELECT g.starts_at FROM cinegeek_private_monthly_grants g WHERE g.user_id=p_user),latest.original_purchased_at);
    INSERT INTO companion_pro_entitlements(user_id,plan,anchor,valid_until,revoked,verified_transaction_id)
      VALUES(p_user,plan_name,anchor_time,latest.expires_at,NOT active,'apple-production:'||latest.transaction_id)
    ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,valid_until=excluded.valid_until,revoked=excluded.revoked,
      verified_transaction_id=excluded.verified_transaction_id;
    IF NOT active THEN
      UPDATE companion_question_requests SET status='released' WHERE user_id=p_user AND source='monthly' AND status IN ('working','paused');
    END IF;
  END IF;
  RETURN jsonb_build_object('acknowledged',true,'environment','Production','transactionId',tid,
    'plan',public.cinegeek_plan(p_user),'allowance',public.companion_allowance_for(p_user),'purchasesEnabled',coalesce((SELECT sales_enabled FROM apple_production_policy WHERE id),false));
END;
$function$

-- apple_review_can_deliver(uuid); captured definition MD5 02248c094a2b915d3df096ce3fb5e60e
CREATE OR REPLACE FUNCTION public.apple_review_can_deliver(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT enabled FROM apple_review_policy WHERE id),false)
    AND EXISTS(SELECT 1 FROM apple_review_testers WHERE user_id=p_user AND starts_at<=now() AND expires_at>now())
    AND NOT EXISTS(SELECT 1 FROM companion_pro_entitlements WHERE user_id=p_user)
    AND NOT EXISTS(SELECT 1 FROM cinegeek_private_monthly_grants WHERE user_id=p_user);
$function$

-- apple_review_deliver(uuid,jsonb,uuid); captured definition MD5 06b5d53f47a97b39cf94fdd651bc7caa
CREATE OR REPLACE FUNCTION public.apple_review_deliver(p_user uuid, p_verified jsonb, p_notification uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t jsonb:=p_verified->'transaction'; tid text:=t->>'id'; oid text:=t->>'originalId'; product text:=t->>'productId';
  kind text; plan_name text; purchased timestamptz; anchor_time timestamptz; signed_time timestamptz;
  checked_time timestamptz; expiry timestamptz; revocation timestamptz; upgraded_value boolean;
  apple_status integer; owner_row public.apple_review_owners; old public.apple_review_transactions;
  latest public.apple_review_transactions; existing public.apple_review_entitlements;
  changed boolean:=true; active boolean;
BEGIN
  IF NOT public.apple_review_can_deliver(p_user) THEN RAISE EXCEPTION 'Review delivery disabled or account unavailable'; END IF;
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t->>'environment' IS DISTINCT FROM 'Sandbox'
    OR lower(t->>'accountToken') IS DISTINCT FROM p_user::text OR tid IS NULL OR oid IS NULL
    OR tid !~ '^[0-9]{1,30}$' OR oid !~ '^[0-9]{1,30}$'
    OR product IS NULL OR product NOT IN ('app.cinegeek.mobile.pro.monthly','app.cinegeek.mobile.pro.annual')
    OR jsonb_typeof(t->'upgraded') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(t->'purchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'originalPurchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'signedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_verified->'verifiedAt') IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'Invalid verified Sandbox review transaction'; END IF;
  kind:='subscription';
  purchased:=to_timestamp((t->>'purchasedAt')::numeric/1000);
  anchor_time:=to_timestamp((t->>'originalPurchasedAt')::numeric/1000);
  signed_time:=to_timestamp((t->>'signedAt')::numeric/1000);
  checked_time:=to_timestamp((p_verified->>'verifiedAt')::numeric/1000);
  expiry:=to_timestamp((t->>'expiresAt')::numeric/1000);
  revocation:=to_timestamp((t->>'revokedAt')::numeric/1000);
  upgraded_value:=(t->>'upgraded')::boolean;
  apple_status:=(p_verified->>'status')::integer;
  IF anchor_time<'1970-01-01' OR anchor_time>purchased OR purchased>now()+interval '1 minute'
    OR signed_time<purchased OR signed_time>now()+interval '1 minute'
    OR checked_time>now()+interval '1 minute' OR checked_time<now()-interval '10 minutes'
    OR revocation<'1970-01-01' OR revocation>now()+interval '1 minute'
    OR (kind='subscription' AND (expiry IS NULL OR expiry<=purchased OR apple_status IS NULL OR apple_status NOT BETWEEN 1 AND 5))
    THEN RAISE EXCEPTION 'Invalid Sandbox review dates or status'; END IF;

  -- One lineage can never move to another account, including concurrent claims.
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-review:'||oid,0));
  INSERT INTO apple_review_owners(original_id,user_id,account_token,kind) VALUES(oid,p_user,p_user,kind) ON CONFLICT DO NOTHING;
  SELECT * INTO owner_row FROM apple_review_owners WHERE original_id=oid;
  IF owner_row.user_id IS DISTINCT FROM p_user OR owner_row.account_token IS DISTINCT FROM p_user OR owner_row.kind<>kind
    THEN RAISE EXCEPTION 'Apple purchase belongs to another account'; END IF;
  INSERT INTO companion_usage_accounts(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM companion_usage_accounts WHERE user_id=p_user FOR UPDATE;
  IF p_notification IS NOT NULL THEN
    INSERT INTO apple_review_notifications(notification_id,original_id) VALUES(p_notification,oid) ON CONFLICT DO NOTHING;
    IF EXISTS(SELECT 1 FROM apple_review_notifications WHERE notification_id=p_notification AND original_id<>oid)
      THEN RAISE EXCEPTION 'Notification identity changed'; END IF;
  END IF;
  SELECT * INTO old FROM apple_review_transactions WHERE transaction_id=tid;
  IF FOUND THEN
    IF old.original_id<>oid OR old.product_id<>product OR old.purchased_at<>purchased OR old.original_purchased_at<>anchor_time
      THEN RAISE EXCEPTION 'Immutable Apple transaction changed'; END IF;
    IF signed_time<old.signed_at OR checked_time<old.reconciled_at THEN changed:=false;
    ELSIF signed_time=old.signed_at AND (old.revoked_at IS DISTINCT FROM revocation OR old.expires_at IS DISTINCT FROM expiry OR old.upgraded<>upgraded_value)
      THEN RAISE EXCEPTION 'Conflicting Apple signed snapshot';
    ELSIF signed_time=old.signed_at AND checked_time=old.reconciled_at AND old.subscription_status IS DISTINCT FROM apple_status
      THEN RAISE EXCEPTION 'Conflicting Apple status snapshot';
    END IF;
  END IF;
  IF changed THEN
    INSERT INTO apple_review_transactions(transaction_id,original_id,product_id,purchased_at,original_purchased_at,
      signed_at,reconciled_at,expires_at,revoked_at,upgraded,subscription_status)
    VALUES(tid,oid,product,purchased,anchor_time,signed_time,checked_time,expiry,revocation,upgraded_value,apple_status)
    ON CONFLICT(transaction_id) DO UPDATE SET signed_at=excluded.signed_at,reconciled_at=excluded.reconciled_at,
      expires_at=excluded.expires_at,revoked_at=excluded.revoked_at,upgraded=excluded.upgraded,
      subscription_status=excluded.subscription_status;
  END IF;
  IF kind='subscription' THEN
    -- Select the latest period of each lineage including revoked periods, then
    -- the newest purchase. Never resurrect an older period after a refund.
    SELECT x.* INTO latest FROM apple_review_transactions x JOIN apple_review_owners o ON o.original_id=x.original_id
      WHERE o.user_id=p_user AND o.kind='subscription'
      ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1;
    active:=latest.subscription_status=1 AND latest.revoked_at IS NULL AND NOT latest.upgraded AND latest.expires_at>now();
    plan_name:=CASE WHEN latest.product_id='app.cinegeek.mobile.pro.annual' THEN 'annual' ELSE 'monthly' END;
    SELECT * INTO existing FROM apple_review_entitlements WHERE user_id=p_user;
    -- Preserve the allowance anchor across restore, renewal and plan/lineage
    -- changes. A switch must never provide a second set of 15 in that month.
    anchor_time:=coalesce(existing.anchor,latest.original_purchased_at);
    INSERT INTO apple_review_entitlements(user_id,plan,anchor,valid_until,revoked,verified_transaction_id)
      VALUES(p_user,plan_name,anchor_time,latest.expires_at,NOT active,'apple-review:'||latest.transaction_id)
    ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,valid_until=excluded.valid_until,revoked=excluded.revoked,
      verified_transaction_id=excluded.verified_transaction_id;
    IF NOT active THEN
      UPDATE companion_question_requests SET status='released' WHERE user_id=p_user AND source='monthly' AND status IN ('working','paused');
    END IF;
  END IF;
  RETURN jsonb_build_object('acknowledged',true,'environment','Sandbox','transactionId',tid,
    'plan',public.cinegeek_plan(p_user),'allowance',public.companion_allowance_for(p_user),'purchasesEnabled',false);
END;
$function$

-- get_apple_purchase_configuration(); captured definition MD5 6a422eb8cb2f2cd882e1d3bec9fc897e
CREATE OR REPLACE FUNCTION public.get_apple_purchase_configuration()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN jsonb_build_object('environment','Production','salesEnabled',
    coalesce((SELECT enabled AND sales_enabled FROM apple_production_policy WHERE id),false),
    'restoreEnabled',coalesce((SELECT enabled FROM apple_production_policy WHERE id),false));
END;
$function$

-- get_apple_review_configuration(); captured definition MD5 91d2f4c8950305195cdfde056445bc35
CREATE OR REPLACE FUNCTION public.get_apple_review_configuration()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN jsonb_build_object('environment','Sandbox','salesEnabled',
    public.apple_review_can_deliver(auth.uid()) AND coalesce((SELECT sales_enabled FROM apple_review_policy WHERE id),false),
    'restoreEnabled',public.apple_review_can_deliver(auth.uid()));
END;
$function$
