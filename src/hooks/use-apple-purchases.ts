import {useEffect, useRef, useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {nativePurchases, type StorePrice} from '@/lib/storekit';
import {tierRpc} from '@/lib/tier-rpc';
import {accountChanged} from '@/lib/pro-access';
import {deliverAppReceipt, readAppPurchaseConfiguration, type AppReceipt, type PurchaseEnvironment} from '@/lib/apple-purchases';

const ids = {monthly: 'app.cinegeek.mobile.pro.monthly', annual: 'app.cinegeek.mobile.pro.annual'} as const;
export type PurchaseOutcome = 'verified' | 'pending' | 'cancelled' | 'failed' | 'unavailable';
const account = async () => {
  const {data, error} = await supabase.auth.getSession();
  return error || !data.session ? null : {id: data.session.user.id, token: data.session.access_token};
};
async function configuration(environment: PurchaseEnvironment) {
  const {data, error} = await tierRpc(environment === 'Sandbox' ? 'get_apple_review_configuration' : 'get_apple_purchase_configuration');
  const config = error ? null : readAppPurchaseConfiguration(data, environment);
  if (!config) throw Error('Couldn’t load subscriptions. Please try again.');
  return config;
}
function store(environment: PurchaseEnvironment) {
  const native = nativePurchases!;
  // Fixed adapters: receipts/callers cannot choose a server or project URL.
  return environment === 'Sandbox' ? {
    products: () => native.reviewProducts(),
    purchase: (plan: keyof typeof ids, user: string) => native.reviewPurchase({productId: ids[plan], accountToken: user}),
    history: (user: string) => native.reviewHistory({accountToken: user}),
    restore: (user: string) => native.reviewRestore({accountToken: user}),
    finish: (id: string, user: string) => native.reviewFinish({id, accountToken: user}),
  } : {
    products: () => native.productionProducts(),
    purchase: (plan: keyof typeof ids, user: string) => native.productionPurchase({productId: ids[plan], accountToken: user}),
    history: (user: string) => native.productionHistory({accountToken: user}),
    restore: (user: string) => native.productionRestore({accountToken: user}),
    finish: (id: string, user: string) => native.productionFinish({id, accountToken: user}),
  };
}
const deliver = (receipt: AppReceipt, environment: PurchaseEnvironment, restoring = false, purchaseAccountToken?: string) => deliverAppReceipt(receipt, environment, {
  account,
  send: async (jws, token, restore) => {
    const {data, error} = await supabase.functions.invoke(environment === 'Sandbox' ? 'apple-review-purchases' : 'apple-purchases', {
      headers: {Authorization: `Bearer ${token}`}, body: {signedTransactionInfo: jws, ...(restore ? {restore: true} : {})},
    });
    if (error) {
      // Only this explicit server code gets account guidance; never expose raw
      // provider or database errors to the customer.
      const response = error.context;
      if (response instanceof Response && response.status === 409) {
        const failure = await response.clone().json().catch(() => null);
        if (failure?.error === 'purchase_account_required') throw Error('Sign in to the CineGeek account used for this subscription, then restore purchases.');
      }
      throw Error('Purchase verification is pending. Restore to retry.');
    }
    return data;
  },
  finish: (id, user) => store(environment).finish(id, user),
}, restoring, purchaseAccountToken);

export function useApplePurchases(options: {enabled?: boolean} = {}) {
  const enabled = options.enabled !== false;
  const [ready, setReady] = useState({sales: false, restore: false});
  const [environment, setEnvironment] = useState<PurchaseEnvironment | null>(null);
  const [refundTesting, setRefundTesting] = useState(false);
  const [prices, setPrices] = useState<StorePrice[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(!!nativePurchases && enabled);
  const [loadError, setLoadError] = useState('');
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<'recover'|'monthly'|'annual'|'restore'|'manage'|'refund'|null>(null);
  const pending = useRef(false), revision = useRef(0), alive = useRef(false);
  useEffect(() => {
    if (!nativePurchases || !enabled) return;
    let active = true; alive.current = true;
    let viewerIdentity: string | null | undefined;
    const epoch = revision;
    const recover = async (user: string, turn: number, env: PurchaseEnvironment, purchaseAccountToken: string) => {
      if (pending.current || !active || turn !== epoch.current) return;
      pending.current = true; setBusy(true); setActivity('recover');
      try {
        const {receipts} = await store(env).history(purchaseAccountToken);
        if (receipts.length > 50) return;
        for (const receipt of receipts) {
          if (!active || turn !== epoch.current || (await account())?.id !== user) return;
          await deliver(receipt, env, false, purchaseAccountToken);
        }
        if (receipts.length && active && turn === epoch.current) accountChanged();
      } catch { /* Leave unfinished receipts for explicit Restore or the next foreground. */ }
      finally {pending.current = false; if (active) {setBusy(false); setActivity(null);}}
    };
    async function refresh() {
      const turn = ++revision.current;
      setLoading(true); setLoadError('');
      setReady({sales: false, restore: false}); setPrices([]); setEnvironment(null); setRefundTesting(false);
      try {
        const production = await nativePurchases!.productionStatus();
        const review = production.enabled ? null : await nativePurchases!.reviewStatus?.();
        const env: PurchaseEnvironment | null = production.enabled && production.environment === 'Production'
          ? 'Production' : review?.enabled && review.environment === 'Sandbox' ? 'Sandbox' : null;
        if (!env) throw Error('Couldn’t connect to the App Store. Please try again.');
        if (!active || turn !== revision.current) return;
        setRefundTesting(env === 'Sandbox' && review?.refundTestingEnabled === true);
        setEnvironment(env); // Managing cancellation must not depend on backend availability.
        const viewer = await account();
        if (!active || turn !== revision.current) return;
        viewerIdentity = viewer?.id ?? null;
        if (!viewer) return;
        const config = await configuration(env);
        const products = config.salesEnabled ? await store(env).products() : {products: []};
        if (!active || turn !== revision.current || (await account())?.id !== viewer.id) return;
        const complete = Object.values(ids).every(id => products.products.some(p => p.id === id && p.price
          && (id !== ids.annual || p.monthlyEquivalent)));
        setEnvironment(env); setPrices(products.products);
        setReady({sales: config.salesEnabled && complete, restore: config.restoreEnabled});
        if (config.restoreEnabled) void recover(viewer.id, turn, env, config.purchaseAccountToken ?? viewer.id);
        if (!config.salesEnabled || !complete) throw Error('Subscriptions are temporarily unavailable. Please try again.');
      } catch {
        if (active && turn === revision.current) setLoadError('Couldn’t load subscriptions. Check your connection and try again.');
      } finally { if (active && turn === revision.current) setLoading(false); }
    }
    void refresh();
    const {data: {subscription}} = supabase.auth.onAuthStateChange((_event, session) => {
      const nextViewer = session?.user.id ?? null;
      // Returning from Apple's sheet may refresh the same user's session.
      // Keep that purchase alive; delivery still rechecks the current account.
      if (nextViewer === viewerIdentity) {
        if (!pending.current) queueMicrotask(() => {if (active) void refresh();});
        return;
      }
      viewerIdentity = nextViewer;
      ++revision.current; setReady({sales: false, restore: false}); setPrices([]); setMessage(''); setEnvironment(null); setRefundTesting(false);
      queueMicrotask(() => {if (active) void refresh();});
    });
    const foreground = () => {if (document.visibilityState === 'visible' && !pending.current) void refresh();};
    document.addEventListener('visibilitychange', foreground);
    let removeListener: (() => void) | undefined;
    void nativePurchases.addListener('transactionsChanged', foreground).then(listener => {
      if (!active) void listener.remove(); else removeListener = () => {void listener.remove();};
    }).catch(() => {});
    return () => {active = false; alive.current = false; ++epoch.current; subscription.unsubscribe(); removeListener?.(); document.removeEventListener('visibilitychange', foreground);};
  }, [enabled, refreshIndex]);
  const run = async (action: 'restore'|'monthly'|'annual'): Promise<PurchaseOutcome> => {
    if (!nativePurchases || !enabled || !environment || pending.current) return 'unavailable';
    pending.current = true; setBusy(true); setActivity(action); setMessage('');
    const turn = revision.current, env = environment;
    const current = () => alive.current && turn === revision.current;
    try {
      const viewer = await account(); if (!viewer) throw Error('Your session expired. Reopen CineGeek and try again.');
      const config = await configuration(env);
      if (action === 'restore' ? !config.restoreEnabled : !config.salesEnabled) throw Error('Subscriptions are temporarily unavailable. Please try again.');
      if ((await account())?.id !== viewer.id || !current()) return 'unavailable';
      let receipts: AppReceipt[];
      if (action === 'restore') receipts = (await store(env).restore(viewer.id)).receipts;
      else {
        const result = await store(env).purchase(action, config.purchaseAccountToken ?? viewer.id);
        if (result.state === 'cancelled') {if (current()) setMessage('Purchase cancelled. Your plan has not changed.'); return 'cancelled';}
        if (result.state === 'pending') {if (current()) setMessage('Waiting for Apple’s approval. Your plan has not changed yet.'); return 'pending';}
        if (!result.receipt) throw Error('Purchase verification is pending. Restore to retry.');
        receipts = [result.receipt];
      }
      if (receipts.length > 50) throw Error('Purchase verification is pending. Please try again.');
      let activePlan = false;
      for (const receipt of receipts) {
        if (!current() || (await account())?.id !== viewer.id) return 'unavailable';
        const result = await deliver(receipt, env, action === 'restore', config.purchaseAccountToken); activePlan = result.plan !== 'free';
      }
      if (!current()) return 'unavailable';
      accountChanged();
      setMessage(receipts.length ? (action === 'restore' ? 'Purchases restored. Your plan is refreshing.' : 'Purchase verified. Your plan is refreshing.') : 'No purchases were found for this Apple account.');
      return activePlan ? 'verified' : 'unavailable';
    } catch (error) {
      if (current()) setMessage(error instanceof Error ? error.message : 'Purchase verification is pending. Restore to retry.');
      return 'failed';
    } finally {pending.current = false; if (alive.current) {setBusy(false); setActivity(null);}}
  };
  const testRefund = async () => {
    if (!nativePurchases || environment !== 'Sandbox' || !refundTesting || !ready.restore || pending.current) return;
    const turn = revision.current;
    pending.current = true; setBusy(true); setActivity('refund'); setMessage('');
    try {
      const viewer = await account();
      const config = await configuration('Sandbox');
      if (!viewer || !config.restoreEnabled || (await account())?.id !== viewer.id || turn !== revision.current) throw Error('Sandbox tests are unavailable for this account.');
      const result = await nativePurchases.reviewTestRefund({accountToken:viewer.id});
      if (alive.current && turn === revision.current) setMessage(result.state === 'submitted'
        ? 'Apple’s Sandbox refund sheet closed. A refund is confirmed only after Apple sends a verified result.' : 'Sandbox refund request cancelled.');
    } catch (error) {
      if (alive.current && turn === revision.current) setMessage(error instanceof Error ? error.message : 'Sandbox refund test is unavailable.');
    } finally {pending.current = false; if (alive.current) {setBusy(false); setActivity(null);}}
  };
  const manage = async () => {
    if (!nativePurchases || !environment || pending.current) return;
    pending.current = true; setBusy(true); setActivity('manage'); setMessage('');
    try { await nativePurchases.manageSubscriptions({environment}); }
    catch { if (alive.current) setMessage('Couldn’t open Apple subscriptions. You can also manage them in your Apple account settings.'); }
    finally {pending.current = false; if (alive.current) {setBusy(false); setActivity(null);}}
  };
  return {ready, busy, loading, loadError, retry: () => setRefreshIndex(n => n + 1), activity, message, prices, environment, manage, canTestRefund: environment === 'Sandbox' && refundTesting && ready.restore, testRefund, purchase: (plan: 'monthly'|'annual') => run(plan), restore: () => run('restore')};
}
