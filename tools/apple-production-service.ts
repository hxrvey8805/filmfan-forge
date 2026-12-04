import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
import {AppStoreServerAPIClient, Environment, SignedDataVerifier} from '@apple/app-store-server-library';
import {APPLE_BUNDLE_ID} from '../supabase/functions/_shared/storekit-catalog.ts';
import {applePurchaseHandlers} from '../supabase/functions/_shared/apple-purchase-service.ts';

export const LIVE_PROJECT_REF = 'pginaazhujdtcjonxjrh';
export const APPLE_APP_ID = 6835132077;
export interface ProductionPurchaseConfig {
  enabled: boolean; projectRef: string; supabaseUrl: string; publicKey: string; ledgerSecret: string;
  signingKey: string; keyId: string; issuerId: string;
}
export function assertProductionPurchaseConfig(config: ProductionPurchaseConfig) {
  if (!config.enabled) throw Error('Production purchase verification is disabled');
  if (config.projectRef !== LIVE_PROJECT_REF || config.supabaseUrl !== `https://${LIVE_PROJECT_REF}.supabase.co`) {
    throw Error('Production purchase project mismatch');
  }
  if (![config.publicKey, config.signingKey, config.keyId, config.issuerId].every(v => typeof v === 'string' && v.length > 0)
    || !/^[a-f0-9]{64}$/.test(config.ledgerSecret)) {
    throw Error('Production purchase credentials are missing');
  }
}

// Prepared only. Importing this file reads no secrets, starts no server and
// performs no requests. Deploying verification never enables the sales flag.
export function createProductionPurchaseService(config: ProductionPurchaseConfig) {
  return createPinnedPurchaseService(config, 'Production');
}
export function createReviewPurchaseService(config: ProductionPurchaseConfig) {
  return createPinnedPurchaseService(config, 'Sandbox');
}
// Environment is fixed by the server route, never inferred from unverified JWS
// or a client field. Sandbox only reaches the separate review ledger.
function createPinnedPurchaseService(config: ProductionPurchaseConfig, environment: 'Production' | 'Sandbox') {
  assertProductionPurchaseConfig(config);
  const prefix = environment === 'Sandbox' ? 'apple_review' : 'apple_production';
  const appleEnvironment = environment === 'Sandbox' ? Environment.SANDBOX : Environment.PRODUCTION;
  const db = createClient(config.supabaseUrl, config.publicKey, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const response = await fetch(`${config.supabaseUrl}/functions/v1/apple-billing-ledger`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${config.ledgerSecret}`},
      body: JSON.stringify({name, args}),
    });
    if (!response.ok) {await response.body?.cancel(); throw Error('Purchase persistence unavailable');}
    const body = await response.json();
    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'data')) throw Error('Purchase persistence unavailable');
    return body.data as T;
  };
  const verifier = new SignedDataVerifier(['AppleRootCA-G2.cer', 'AppleRootCA-G3.cer'].map(name =>
    readFileSync(new URL(`./apple-pki/${name}`, import.meta.url))), true, appleEnvironment, APPLE_BUNDLE_ID,
    environment === 'Production' ? APPLE_APP_ID : undefined);
  const handlers = applePurchaseHandlers({
    enabled: true, verifier,
    api: new AppStoreServerAPIClient(config.signingKey, config.keyId, config.issuerId, APPLE_BUNDLE_ID, appleEnvironment),
    authenticate: async bearer => { const {data, error} = await db.auth.getUser(bearer); return error ? null : data.user?.id ?? null; },
    canDeliver: account => rpc(`${prefix}_can_deliver`, {p_user: account}),
    owner: (originalId, accountToken) => rpc(`${prefix}_owner`, {p_original: originalId, p_token: accountToken}),
    restoreGuest: (account, purchase) => rpc(`${prefix}_restore_guest`, {p_user: account, p_verified: purchase}),
    deliver: (account, purchase, notificationId) => rpc(`${prefix}_deliver`, {
      p_user: account, p_verified: purchase, p_notification: notificationId ?? null,
    }),
    batch: (after, limit) => rpc(`${prefix}_reconcile_batch`, {p_after: after, p_limit: limit}),
  }, environment);
  return {
    ...handlers,
    claimRecovery: () => rpc<{lease: string; cursor: string} | null>(`${prefix}_claim_recovery`, {}),
    finishRecovery: (lease: string, previous: string, cursor: string, complete: boolean, successful: boolean) =>
      rpc<boolean>(`${prefix}_finish_recovery`, {p_lease: lease, p_previous: previous,
        p_cursor: cursor, p_complete: complete, p_successful: successful}),
  };
}
