-- Guest subscription restoration. No policy activation, purchases or budget changes.
-- Apple-signed account tokens stay immutable. An explicit Restore may transfer
-- only an anonymous guest's entitlement; it never exposes or moves their data.
-- Registered and deleted owners remain protected. All calls are server-only.
BEGIN;

CREATE OR REPLACE FUNCTION public.apple_production_deliver(p_user uuid,p_verified jsonb,p_notification uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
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
    OR jsonb_typeof(t->'accountToken') IS DISTINCT FROM 'string'
    OR (t->>'accountToken') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR tid IS NULL OR oid IS NULL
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

  -- Delivery never changes the owner. Only the explicit guest Restore below may do so.
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-production:'||oid,0));
  INSERT INTO apple_production_owners(original_id,user_id,account_token,kind)
    SELECT oid,p_user,p_user,kind WHERE lower(t->>'accountToken')=p_user::text ON CONFLICT DO NOTHING;
  SELECT * INTO owner_row FROM apple_production_owners WHERE original_id=oid;
  IF owner_row.user_id IS DISTINCT FROM p_user OR owner_row.account_token IS DISTINCT FROM (t->>'accountToken')::uuid OR owner_row.kind<>kind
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
$$;

CREATE FUNCTION public.apple_production_owner(p_original text,p_token uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE owner_row public.apple_production_owners;
BEGIN
  IF p_original IS NULL OR p_original !~ '^[0-9]{1,30}$' OR p_token IS NULL THEN RAISE EXCEPTION 'Invalid purchase identity'; END IF;
  SELECT * INTO owner_row FROM apple_production_owners WHERE original_id=p_original;
  IF FOUND THEN
    IF owner_row.account_token IS DISTINCT FROM p_token THEN RAISE EXCEPTION 'Purchase token changed'; END IF;
    RETURN owner_row.user_id;
  END IF;
  RETURN (SELECT id FROM auth.users WHERE id=p_token);
END;
$$;

CREATE FUNCTION public.apple_production_restore_guest(p_user uuid,p_verified jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  t jsonb:=p_verified->'transaction'; oid text:=t->>'originalId';
  previous_owner uuid; original_token uuid; guest boolean;
  latest public.apple_production_transactions; ack jsonb;
BEGIN
  IF oid IS NULL OR oid !~ '^[0-9]{1,30}$' OR NOT public.apple_production_can_deliver(p_user) THEN RAISE EXCEPTION 'Restore unavailable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-production:'||oid,0));
  SELECT user_id,account_token INTO previous_owner,original_token FROM apple_production_owners WHERE original_id=oid;
  IF NOT FOUND OR previous_owner=p_user THEN
    RETURN public.apple_production_deliver(p_user,p_verified,NULL);
  END IF;
  -- An Apple receipt must never recover an erased library or a registered
  -- CineGeek account. Lock the auth row so account conversion cannot race this.
  IF previous_owner IS NULL THEN RETURN jsonb_build_object('acknowledged',false,'error','purchase_account_required'); END IF;
  PERFORM 1 FROM auth.users WHERE id IN (previous_owner,p_user) ORDER BY id FOR UPDATE;
  SELECT is_anonymous INTO guest FROM auth.users WHERE id=previous_owner;
  IF guest IS DISTINCT FROM true THEN RETURN jsonb_build_object('acknowledged',false,'error','purchase_account_required'); END IF;
  IF original_token IS DISTINCT FROM (t->>'accountToken')::uuid
    OR p_verified->'active' IS DISTINCT FROM 'true'::jsonb OR p_verified->>'status' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'Purchase account required'; END IF;
  INSERT INTO companion_usage_accounts(user_id) VALUES(previous_owner),(p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM companion_usage_accounts WHERE user_id IN (previous_owner,p_user) ORDER BY user_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM apple_production_transactions WHERE original_id=oid
    AND reconciled_at>to_timestamp((p_verified->>'verifiedAt')::numeric/1000)) THEN RAISE EXCEPTION 'Restore snapshot is stale'; END IF;
  UPDATE companion_pro_entitlements SET revoked=true,verified_transaction_id='transferred:'||oid||':'||previous_owner::text
    WHERE user_id=previous_owner;
  UPDATE apple_production_owners SET user_id=p_user WHERE original_id=oid;
  -- Full delivery validation happens in the same transaction. A malformed,
  -- stale or wrong-environment payload rolls back the ownership change too.
  ack:=public.apple_production_deliver(p_user,p_verified,NULL);
  SELECT x.* INTO latest FROM apple_production_transactions x JOIN apple_production_owners o ON o.original_id=x.original_id
    WHERE o.user_id=previous_owner ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1;
  IF FOUND THEN
    UPDATE companion_pro_entitlements SET
      plan=CASE WHEN latest.product_id='app.cinegeek.mobile.pro.annual' THEN 'annual' ELSE 'monthly' END,
      valid_until=latest.expires_at,
      revoked=NOT (latest.subscription_status=1 AND latest.revoked_at IS NULL AND NOT latest.upgraded AND latest.expires_at>now()),
      verified_transaction_id='apple-production:'||latest.transaction_id
      WHERE user_id=previous_owner;
  ELSE
    UPDATE companion_pro_entitlements SET revoked=true WHERE user_id=previous_owner;
  END IF;
  UPDATE companion_question_requests SET status='released' WHERE user_id=previous_owner AND source='monthly' AND status IN ('working','paused');
  RETURN ack;
END;
$$;
REVOKE ALL ON FUNCTION public.apple_production_owner(text,uuid),public.apple_production_restore_guest(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apple_production_owner(text,uuid),public.apple_production_restore_guest(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.apple_review_deliver(p_user uuid,p_verified jsonb,p_notification uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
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
    OR jsonb_typeof(t->'accountToken') IS DISTINCT FROM 'string'
    OR (t->>'accountToken') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR tid IS NULL OR oid IS NULL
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

  -- Delivery never changes the owner. Only the explicit guest Restore below may do so.
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-review:'||oid,0));
  INSERT INTO apple_review_owners(original_id,user_id,account_token,kind)
    SELECT oid,p_user,p_user,kind WHERE lower(t->>'accountToken')=p_user::text ON CONFLICT DO NOTHING;
  SELECT * INTO owner_row FROM apple_review_owners WHERE original_id=oid;
  IF owner_row.user_id IS DISTINCT FROM p_user OR owner_row.account_token IS DISTINCT FROM (t->>'accountToken')::uuid OR owner_row.kind<>kind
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
$$;

CREATE FUNCTION public.apple_review_owner(p_original text,p_token uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE owner_row public.apple_review_owners;
BEGIN
  IF p_original IS NULL OR p_original !~ '^[0-9]{1,30}$' OR p_token IS NULL THEN RAISE EXCEPTION 'Invalid purchase identity'; END IF;
  SELECT * INTO owner_row FROM apple_review_owners WHERE original_id=p_original;
  IF FOUND THEN
    IF owner_row.account_token IS DISTINCT FROM p_token THEN RAISE EXCEPTION 'Purchase token changed'; END IF;
    RETURN owner_row.user_id;
  END IF;
  RETURN (SELECT id FROM auth.users WHERE id=p_token);
END;
$$;

CREATE FUNCTION public.apple_review_restore_guest(p_user uuid,p_verified jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  t jsonb:=p_verified->'transaction'; oid text:=t->>'originalId';
  previous_owner uuid; original_token uuid; guest boolean;
  latest public.apple_review_transactions; ack jsonb;
BEGIN
  IF oid IS NULL OR oid !~ '^[0-9]{1,30}$' OR NOT public.apple_review_can_deliver(p_user) THEN RAISE EXCEPTION 'Restore unavailable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-review:'||oid,0));
  SELECT user_id,account_token INTO previous_owner,original_token FROM apple_review_owners WHERE original_id=oid;
  IF NOT FOUND OR previous_owner=p_user THEN
    RETURN public.apple_review_deliver(p_user,p_verified,NULL);
  END IF;
  -- An Apple receipt must never recover an erased library or a registered
  -- CineGeek account. Lock the auth row so account conversion cannot race this.
  IF previous_owner IS NULL THEN RETURN jsonb_build_object('acknowledged',false,'error','purchase_account_required'); END IF;
  PERFORM 1 FROM auth.users WHERE id IN (previous_owner,p_user) ORDER BY id FOR UPDATE;
  SELECT is_anonymous INTO guest FROM auth.users WHERE id=previous_owner;
  IF guest IS DISTINCT FROM true THEN RETURN jsonb_build_object('acknowledged',false,'error','purchase_account_required'); END IF;
  IF original_token IS DISTINCT FROM (t->>'accountToken')::uuid
    OR p_verified->'active' IS DISTINCT FROM 'true'::jsonb OR p_verified->>'status' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'Purchase account required'; END IF;
  INSERT INTO companion_usage_accounts(user_id) VALUES(previous_owner),(p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM companion_usage_accounts WHERE user_id IN (previous_owner,p_user) ORDER BY user_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM apple_review_transactions WHERE original_id=oid
    AND reconciled_at>to_timestamp((p_verified->>'verifiedAt')::numeric/1000)) THEN RAISE EXCEPTION 'Restore snapshot is stale'; END IF;
  UPDATE apple_review_entitlements SET revoked=true,verified_transaction_id='transferred:'||oid||':'||previous_owner::text
    WHERE user_id=previous_owner;
  UPDATE apple_review_owners SET user_id=p_user WHERE original_id=oid;
  -- Full delivery validation happens in the same transaction. A malformed,
  -- stale or wrong-environment payload rolls back the ownership change too.
  ack:=public.apple_review_deliver(p_user,p_verified,NULL);
  SELECT x.* INTO latest FROM apple_review_transactions x JOIN apple_review_owners o ON o.original_id=x.original_id
    WHERE o.user_id=previous_owner ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1;
  IF FOUND THEN
    UPDATE apple_review_entitlements SET
      plan=CASE WHEN latest.product_id='app.cinegeek.mobile.pro.annual' THEN 'annual' ELSE 'monthly' END,
      valid_until=latest.expires_at,
      revoked=NOT (latest.subscription_status=1 AND latest.revoked_at IS NULL AND NOT latest.upgraded AND latest.expires_at>now()),
      verified_transaction_id='apple-review:'||latest.transaction_id
      WHERE user_id=previous_owner;
  ELSE
    UPDATE apple_review_entitlements SET revoked=true WHERE user_id=previous_owner;
  END IF;
  UPDATE companion_question_requests SET status='released' WHERE user_id=previous_owner AND source='monthly' AND status IN ('working','paused');
  RETURN ack;
END;
$$;
REVOKE ALL ON FUNCTION public.apple_review_owner(text,uuid),public.apple_review_restore_guest(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apple_review_owner(text,uuid),public.apple_review_restore_guest(uuid,jsonb) TO service_role;


CREATE OR REPLACE FUNCTION public.get_apple_purchase_configuration()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN jsonb_build_object('environment','Production','purchaseAccountToken',coalesce((SELECT o.account_token FROM apple_production_owners o JOIN apple_production_transactions t ON t.original_id=o.original_id WHERE o.user_id=auth.uid() ORDER BY t.purchased_at DESC,t.transaction_id::numeric DESC LIMIT 1),auth.uid()),'salesEnabled',
    coalesce((SELECT enabled AND sales_enabled FROM apple_production_policy WHERE id),false),
    'restoreEnabled',coalesce((SELECT enabled FROM apple_production_policy WHERE id),false));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_apple_review_configuration()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN jsonb_build_object('environment','Sandbox','purchaseAccountToken',coalesce((SELECT o.account_token FROM apple_review_owners o JOIN apple_review_transactions t ON t.original_id=o.original_id WHERE o.user_id=auth.uid() ORDER BY t.purchased_at DESC,t.transaction_id::numeric DESC LIMIT 1),auth.uid()),'salesEnabled',
    public.apple_review_can_deliver(auth.uid()) AND coalesce((SELECT sales_enabled FROM apple_review_policy WHERE id),false),
    'restoreEnabled',public.apple_review_can_deliver(auth.uid()));
END;
$$;
COMMIT;
