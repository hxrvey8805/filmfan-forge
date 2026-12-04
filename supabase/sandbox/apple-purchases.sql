-- ISOLATED SANDBOX ONLY. Deliberately outside supabase/migrations: never deploy
-- with the production migrations. Requires the staged allowance/XP migrations.
-- No activation, testers, credentials, products or money are created here.
BEGIN;
CREATE TABLE public.apple_sandbox_policy (
  id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.apple_sandbox_policy(id) VALUES(true);
CREATE TABLE public.apple_sandbox_testers (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
-- Preserve a tombstone when an account is deleted. Its Apple purchase cannot
-- be claimed by a new account. No receipt JWS or customer payment data stored.
CREATE TABLE public.apple_sandbox_owners (
  original_id text PRIMARY KEY CHECK(original_id ~ '^[0-9]{1,30}$'),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  account_token uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('subscription','consumable'))
);
CREATE TABLE public.apple_sandbox_transactions (
  transaction_id text PRIMARY KEY CHECK(transaction_id ~ '^[0-9]{1,30}$'),
  original_id text NOT NULL REFERENCES public.apple_sandbox_owners(original_id),
  product_id text NOT NULL CHECK(product_id IN ('app.cinegeek.mobile.pro.monthly',
    'app.cinegeek.mobile.pro.annual','app.cinegeek.mobile.test.questions5')),
  purchased_at timestamptz NOT NULL, original_purchased_at timestamptz NOT NULL,
  signed_at timestamptz NOT NULL, reconciled_at timestamptz NOT NULL,
  expires_at timestamptz, revoked_at timestamptz, upgraded boolean NOT NULL,
  subscription_status integer CHECK(subscription_status BETWEEN 1 AND 5),
  credited_questions integer NOT NULL DEFAULT 0 CHECK(credited_questions IN (0,5)),
  CHECK(original_purchased_at<=purchased_at AND signed_at>=purchased_at),
  CHECK(expires_at IS NULL OR expires_at>purchased_at)
);
CREATE INDEX apple_sandbox_lineage ON public.apple_sandbox_transactions(original_id,purchased_at DESC);
CREATE TABLE public.apple_sandbox_notifications (
  notification_id uuid PRIMARY KEY,
  original_id text NOT NULL REFERENCES public.apple_sandbox_owners(original_id),
  received_at timestamptz NOT NULL DEFAULT now()
);
-- Debt does not remove XP or included questions. Future purchased credits
-- first replace refunded credits that have already been spent.
ALTER TABLE public.companion_usage_accounts ADD COLUMN pack_refund_debt bigint NOT NULL DEFAULT 0 CHECK(pack_refund_debt>=0);
ALTER TABLE public.apple_sandbox_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apple_sandbox_testers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apple_sandbox_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apple_sandbox_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apple_sandbox_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.apple_sandbox_policy,public.apple_sandbox_testers,public.apple_sandbox_owners,
  public.apple_sandbox_transactions,public.apple_sandbox_notifications FROM PUBLIC,anon,authenticated,service_role;
-- In this isolated backend, all purchase writes must use the verified delivery
-- boundary. Neither browsers nor the server role can bypass its ledger.
REVOKE INSERT,UPDATE ON public.companion_pro_entitlements FROM service_role;
REVOKE EXECUTE ON FUNCTION public.grant_companion_question_pack(uuid,text,integer) FROM service_role;

CREATE FUNCTION public.apple_sandbox_can_deliver(p_user uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT coalesce((SELECT enabled FROM apple_sandbox_policy WHERE id),false)
    AND EXISTS(SELECT 1 FROM apple_sandbox_testers WHERE user_id=p_user);
$$;

CREATE FUNCTION public.apple_sandbox_deliver(p_user uuid,p_verified jsonb,p_notification uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  t jsonb:=p_verified->'transaction'; tid text:=t->>'id'; oid text:=t->>'originalId'; product text:=t->>'productId';
  kind text; plan_name text; purchased timestamptz; anchor_time timestamptz; signed_time timestamptz;
  checked_time timestamptz; expiry timestamptz; revocation timestamptz; upgraded_value boolean;
  apple_status integer; owner_row public.apple_sandbox_owners; old public.apple_sandbox_transactions;
  latest public.apple_sandbox_transactions; existing public.companion_pro_entitlements;
  credits integer; delta integer; net bigint; changed boolean:=true; active boolean;
BEGIN
  IF NOT public.apple_sandbox_can_deliver(p_user) THEN RAISE EXCEPTION 'Sandbox delivery disabled or account not enrolled'; END IF;
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t->>'environment' IS DISTINCT FROM 'Sandbox'
    OR lower(t->>'accountToken') IS DISTINCT FROM p_user::text OR tid IS NULL OR oid IS NULL
    OR tid !~ '^[0-9]{1,30}$' OR oid !~ '^[0-9]{1,30}$'
    OR product IS NULL OR product NOT IN ('app.cinegeek.mobile.pro.monthly','app.cinegeek.mobile.pro.annual','app.cinegeek.mobile.test.questions5')
    OR jsonb_typeof(t->'upgraded') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(t->'purchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'originalPurchasedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(t->'signedAt') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_verified->'verifiedAt') IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'Invalid verified Sandbox transaction'; END IF;
  kind:=CASE WHEN product='app.cinegeek.mobile.test.questions5' THEN 'consumable' ELSE 'subscription' END;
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
    OR (kind='consumable' AND (expiry IS NOT NULL OR apple_status IS NOT NULL OR upgraded_value))
    THEN RAISE EXCEPTION 'Invalid Sandbox dates or status'; END IF;

  -- One lineage can never move to another account, including concurrent claims.
  PERFORM pg_advisory_xact_lock(hashtextextended('apple-sandbox:'||oid,0));
  INSERT INTO apple_sandbox_owners(original_id,user_id,account_token,kind) VALUES(oid,p_user,p_user,kind) ON CONFLICT DO NOTHING;
  SELECT * INTO owner_row FROM apple_sandbox_owners WHERE original_id=oid;
  IF owner_row.user_id IS DISTINCT FROM p_user OR owner_row.account_token IS DISTINCT FROM p_user OR owner_row.kind<>kind
    THEN RAISE EXCEPTION 'Apple purchase belongs to another account'; END IF;
  INSERT INTO companion_usage_accounts(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM companion_usage_accounts WHERE user_id=p_user FOR UPDATE;
  IF p_notification IS NOT NULL THEN
    INSERT INTO apple_sandbox_notifications(notification_id,original_id) VALUES(p_notification,oid) ON CONFLICT DO NOTHING;
    IF EXISTS(SELECT 1 FROM apple_sandbox_notifications WHERE notification_id=p_notification AND original_id<>oid)
      THEN RAISE EXCEPTION 'Notification identity changed'; END IF;
  END IF;
  SELECT * INTO old FROM apple_sandbox_transactions WHERE transaction_id=tid;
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
    credits:=CASE WHEN kind='consumable' AND revocation IS NULL THEN 5 ELSE 0 END;
    INSERT INTO apple_sandbox_transactions(transaction_id,original_id,product_id,purchased_at,original_purchased_at,
      signed_at,reconciled_at,expires_at,revoked_at,upgraded,subscription_status,credited_questions)
    VALUES(tid,oid,product,purchased,anchor_time,signed_time,checked_time,expiry,revocation,upgraded_value,apple_status,credits)
    ON CONFLICT(transaction_id) DO UPDATE SET signed_at=excluded.signed_at,reconciled_at=excluded.reconciled_at,
      expires_at=excluded.expires_at,revoked_at=excluded.revoked_at,upgraded=excluded.upgraded,
      subscription_status=excluded.subscription_status,credited_questions=excluded.credited_questions;
    IF kind='consumable' THEN
      delta:=credits-coalesce(old.credited_questions,0);
      INSERT INTO companion_question_packs(transaction_id,user_id,questions) VALUES('apple-sandbox:'||tid,p_user,5) ON CONFLICT DO NOTHING;
      IF delta<0 THEN
        -- An in-flight question cannot spend a refunded reservation afterwards.
        -- Its provider cost stays on the separate money ledger.
        UPDATE companion_question_requests SET status='released' WHERE user_id=p_user AND source='pack' AND status IN ('working','paused');
      END IF;
      SELECT pack_questions-pack_refund_debt+delta INTO net FROM companion_usage_accounts WHERE user_id=p_user;
      UPDATE companion_usage_accounts SET pack_questions=greatest(0,net),pack_refund_debt=greatest(0,-net) WHERE user_id=p_user;
    END IF;
  END IF;
  IF kind='subscription' THEN
    -- Select the latest period of each lineage including revoked periods, then
    -- the newest purchase. Never resurrect an older period after a refund.
    SELECT x.* INTO latest FROM apple_sandbox_transactions x JOIN apple_sandbox_owners o ON o.original_id=x.original_id
      WHERE o.user_id=p_user AND o.kind='subscription'
      ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1;
    active:=latest.subscription_status=1 AND latest.revoked_at IS NULL AND NOT latest.upgraded AND latest.expires_at>now();
    plan_name:=CASE WHEN latest.product_id='app.cinegeek.mobile.pro.annual' THEN 'annual' ELSE 'monthly' END;
    SELECT * INTO existing FROM companion_pro_entitlements WHERE user_id=p_user;
    -- Preserve the allowance anchor across restore, renewal and plan/lineage
    -- changes. A switch must never provide a second set of 15 in that month.
    anchor_time:=coalesce(existing.anchor,latest.original_purchased_at);
    INSERT INTO companion_pro_entitlements(user_id,plan,anchor,valid_until,revoked,verified_transaction_id)
      VALUES(p_user,plan_name,anchor_time,latest.expires_at,NOT active,'apple-sandbox:'||latest.transaction_id)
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

-- A bounded worker can re-fetch Apple state after missed notifications. Packs
-- remain eligible after refund so REFUND_REVERSED can be recovered as well.
CREATE FUNCTION public.apple_sandbox_reconcile_batch(p_after text DEFAULT '',p_limit integer DEFAULT 50)
RETURNS TABLE(transaction_id text,user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT coalesce((SELECT enabled FROM apple_sandbox_policy WHERE id),false) THEN RAISE EXCEPTION 'Sandbox delivery disabled'; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_after IS NULL THEN RAISE EXCEPTION 'Invalid batch'; END IF;
  RETURN QUERY SELECT t.transaction_id,o.user_id FROM apple_sandbox_transactions t
    JOIN apple_sandbox_owners o ON o.original_id=t.original_id JOIN apple_sandbox_testers e ON e.user_id=o.user_id
    WHERE t.transaction_id>p_after AND (o.kind='consumable' OR t.transaction_id=(SELECT x.transaction_id
      FROM apple_sandbox_transactions x WHERE x.original_id=t.original_id ORDER BY x.purchased_at DESC,x.transaction_id::numeric DESC LIMIT 1))
    ORDER BY t.transaction_id LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.apple_sandbox_can_deliver(uuid),public.apple_sandbox_deliver(uuid,jsonb,uuid),
  public.apple_sandbox_reconcile_batch(text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apple_sandbox_can_deliver(uuid),public.apple_sandbox_deliver(uuid,jsonb,uuid),
  public.apple_sandbox_reconcile_batch(text,integer) TO service_role;
COMMIT;
