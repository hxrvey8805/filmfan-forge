import {createClient} from '@supabase/supabase-js';

export const SANDBOX_REF = 'lpvyfqnxkhqmyviiqjim';
export const SANDBOX_URL = `https://${SANDBOX_REF}.supabase.co`;
export interface SandboxReceipt {
  id: string; accountToken: string; environment: 'Sandbox'; signedTransactionInfo: string;
}
export interface SandboxAccount {id: string; token: string}
export interface SandboxSnapshot {plan: 'free'|'monthly'|'annual'; allowance: Record<string, unknown>}

// This client has its own in-memory login. It cannot read/write the live app's
// stored Supabase session, and it never receives a service or Apple signing key.
export function createSandboxClient(url: string, publishableKey: string) {
  if (url !== SANDBOX_URL || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw Error('Isolated Sandbox configuration is required.');
  }
  return createClient(url, publishableKey, {global: {fetch: (input, init) => fetch(input, {
    ...init, signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  })}, auth: {
    persistSession: false, detectSessionInUrl: false, autoRefreshToken: false,
    storageKey: 'cinegeek-apple-sandbox-memory-only',
  }});
}

export async function deliverSandboxReceipt(receipt: SandboxReceipt, deps: {
  account(): SandboxAccount|null;
  send(jws: string, token: string): Promise<unknown>;
  finish(id: string, account: string): Promise<void>;
}) {
  const account = deps.account();
  if (!account || receipt.environment !== 'Sandbox' || receipt.accountToken !== account.id
    || !/^\d{1,30}$/.test(receipt.id) || typeof receipt.signedTransactionInfo !== 'string'
    || receipt.signedTransactionInfo.length < 10 || receipt.signedTransactionInfo.length > 24000) {
    throw Error('Invalid Sandbox receipt or account.');
  }
  const ack = await deps.send(receipt.signedTransactionInfo, account.token);
  if (!ack || typeof ack !== 'object' || !('acknowledged' in ack) || ack.acknowledged !== true
    || !('environment' in ack) || ack.environment !== 'Sandbox'
    || !('purchasesEnabled' in ack) || ack.purchasesEnabled !== false
    || !('transactionId' in ack) || typeof ack.transactionId !== 'string' || !/^\d{1,30}$/.test(ack.transactionId)
    || deps.account()?.id !== account.id) {
    throw Error('Server delivery has not been confirmed.');
  }
  // Fresh Apple reconciliation may acknowledge a newer renewal in the same
  // lineage. Finish the submitted receipt, only after durable server delivery.
  await deps.finish(receipt.id, account.id);
}

export async function sendSandboxReceipt(jws: string, token: string, publishableKey: string) {
  const response = await fetch(`${SANDBOX_URL}/functions/v1/apple-sandbox/purchase`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: publishableKey},
    body: JSON.stringify({signedTransactionInfo: jws}), signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error('Sandbox verification is pending. Restore to retry.');
  return response.json() as Promise<unknown>;
}
