import {useCallback, useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {Button} from '@/components/ui/button';
import {nativePurchases, type StorePrice} from '@/lib/storekit';
import {createSandboxClient, deliverSandboxReceipt, sendSandboxReceipt,
  type SandboxAccount, type SandboxReceipt, type SandboxSnapshot} from '@/lib/apple-sandbox-client';
import type {StoreProductId} from '../../supabase/functions/_shared/storekit-catalog';

export default function AppleSandboxLab() {
  const db = useRef<ReturnType<typeof createSandboxClient>|null>(null);
  const account = useRef<SandboxAccount|null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const [ready, setReady] = useState(false), [signedIn, setSignedIn] = useState(false), [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [prices, setPrices] = useState<StorePrice[]>([]);
  const [snapshot, setSnapshot] = useState<SandboxSnapshot|null>(null);
  const [message, setMessage] = useState('Checking the Apple Sandbox build…');
  const [appleReady, setAppleReady] = useState(false);
  const [appleMessage, setAppleMessage] = useState('');
  const key = import.meta.env.VITE_APPLE_SANDBOX_PUBLIC_KEY ?? '';

  const checkApple = useCallback(async (refresh = false) => {
    const status = await nativePurchases?.sandboxStatus(refresh ? {refresh:true} : undefined);
    if (!mounted.current) return false;
    const verified = status?.enabled && status.environment === 'Sandbox';
    const configured = verified || status?.configured === true;
    setAppleReady(!!verified);
    if (!configured) {
      setAppleMessage('Test launch required. Keep CineGeek open after it is launched from the Mac.');
      return false;
    }
    if (!db.current) db.current = createSandboxClient(import.meta.env.VITE_APPLE_SANDBOX_URL ?? '', key);
    setReady(true);
    if (!verified) {
      setAppleMessage(status?.reason === 'apple_receipt_unavailable'
        ? 'Apple’s test receipt is not available yet. Tap Connect Apple Sandbox and use your Apple Sandbox tester login in Apple’s prompt.'
        : 'Apple has not confirmed the Sandbox environment. Purchases are locked. Tap Connect Apple Sandbox to sign in and retry.');
      return true;
    }
    try {
      const products = await nativePurchases!.sandboxProducts();
      if (!mounted.current) return false;
      setPrices(products.products);
      setAppleMessage(products.products.length ? 'Apple Sandbox verified. Test purchases cannot charge real money.'
        : 'Apple returned no test products. App Store Connect product setup needs checking.');
    } catch { if (mounted.current) setAppleMessage('Apple’s test products are unavailable. Tap Connect Apple Sandbox to retry.'); }
    return true;
  }, [key]);

  useEffect(() => {
    mounted.current = true;
    void (async () => {
      try {
        const configured = await checkApple();
        if (!mounted.current || !configured) { if (mounted.current) setMessage('Open the CineGeek Apple Sandbox Debug scheme. This screen cannot make real purchases.'); return; }
        setMessage('Sign in with the separate CineGeek test login you just created.');
      } catch { if (mounted.current) setMessage('Sandbox setup is unavailable. Live purchases remain disabled.'); }
    })();
    return () => { mounted.current = false; account.current = null; void db.current?.auth.signOut({scope:'local'}); };
  }, [checkApple]);

  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    try { await task(); }
    catch { if (mounted.current) setMessage('The Sandbox check did not finish. Use Restore to retry; no live access was changed.'); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  async function session() {
    if (!db.current) throw Error('No Sandbox client');
    const {data, error} = await db.current.auth.getSession();
    if (error || !data.session || data.session.expires_at! * 1000 < Date.now() + 60000) {
      const refreshed = await db.current.auth.refreshSession();
      if (refreshed.error || !refreshed.data.session) throw Error('Sign in required');
      account.current = {id: refreshed.data.session.user.id, token: refreshed.data.session.access_token};
    } else account.current = {id: data.session.user.id, token: data.session.access_token};
    return account.current;
  }
  async function readSnapshot() {
    const who = await session();
    const [access, allowance] = await Promise.all([
      db.current!.rpc('get_cinegeek_access'), db.current!.rpc('get_companion_allowance'),
    ]);
    if (access.error || allowance.error || access.data?.userId !== who.id
      || !['free','monthly','annual'].includes(access.data?.plan) || access.data?.purchasesEnabled !== false) throw Error('No verified plan');
    if (mounted.current) setSnapshot({plan: access.data.plan, allowance: allowance.data});
  }
  async function accept(receipt: SandboxReceipt) {
    await session();
    await deliverSandboxReceipt(receipt, {
      account: () => account.current,
      send: (jws, token) => sendSandboxReceipt(jws, token, key),
      finish: (id, accountToken) => nativePurchases!.sandboxFinish({id, accountToken}),
    });
  }
  async function sync(restoring: boolean) {
    const who = await session();
    const result = await nativePurchases![restoring ? 'sandboxRestore' : 'sandboxHistory']({accountToken: who.id});
    for (const receipt of result.receipts) await accept(receipt);
    await readSnapshot();
    if (mounted.current) setMessage(result.receipts.length
      ? 'Apple receipts verified and test access refreshed by the Sandbox server.'
      : 'No purchases belong to this test login yet. Your server plan is shown above.');
  }
  async function login() {
    if (!email.trim() || !password) { setMessage('Enter the separate test login email and password.'); return; }
    const submittedPassword = password; setPassword('');
    await run(async () => {
      setMessage('Signing in to the isolated test database…');
      const result = await db.current!.auth.signInWithPassword({email: email.trim(), password: submittedPassword});
      if (result.error || !result.data.session) {
        const code=result.error?.code ?? 'sign_in_failed';
        if (/^[a-z_]{1,60}$/.test(code)) console.info(`[CineGeekSandboxAuth] ${code}`);
        setMessage(code==='email_not_confirmed' ? 'This test email still needs confirmation in Supabase. No password change is needed.'
          : 'Check your separate CineGeek test email and password.'); return;
      }
      if (!mounted.current) { await db.current!.auth.signOut({scope:'local'}); return; }
      account.current = {id: result.data.user.id, token: result.data.session.access_token};
      setSignedIn(true);
      if (appleReady) await sync(false);
      else { await readSnapshot(); setMessage('Test login connected. Apple purchases stay locked until Sandbox is verified.'); }
    });
  }
  async function buy(productId: StoreProductId) {
    if (!appleReady) return;
    await run(async () => {
      const who = await session();
      const result = await nativePurchases!.sandboxPurchase({productId, accountToken: who.id});
      if (result.state === 'purchased' && result.receipt) {
        await accept(result.receipt); await readSnapshot();
        setMessage('Sandbox purchase verified and delivered. No real charge or AI call was made.');
      } else if (result.state === 'pending') setMessage('Waiting for Apple approval. No test access granted yet.');
      else if (result.state === 'cancelled') setMessage('Test purchase cancelled.');
      else throw Error('Receipt missing');
    });
  }
  return <main className="min-h-screen bg-background text-foreground px-5 py-12 max-w-xl mx-auto space-y-6">
    <Link to="/purchase-lab" className="text-sm text-primary">Back to purchase tests</Link>
    <header><p className="text-xs uppercase tracking-widest text-primary">Apple Sandbox · no real charges</p>
      <h1 className="text-3xl font-bold mt-2">Test subscriptions</h1>
      <p className="text-muted-foreground mt-3">This uses a separate test account and database. Your everyday CineGeek account stays separate.</p></header>
    <p role="status" className="rounded-xl bg-primary/10 p-3 text-sm">{message}</p>
    <section className="rounded-2xl border border-border p-4 space-y-3"><p className="text-sm" role="status">{appleMessage || 'Checking Apple’s test environment…'}</p>
      <Button variant="outline" disabled={busy} onClick={()=>void run(async()=>{
        const configured=await checkApple(true);
        if(configured&&!db.current){db.current=createSandboxClient(import.meta.env.VITE_APPLE_SANDBOX_URL??'',key);setReady(true);setMessage('Sign in with your separate CineGeek test login.');}
      })}>Connect Apple Sandbox</Button></section>
    {!signedIn && <form className="space-y-3" noValidate onSubmit={e => {e.preventDefault(); if (ready && !busy) void login();}}>
      <label className="block">Test login email<input className="w-full rounded-xl border bg-background p-3 mt-1" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required disabled={!ready||busy}/></label>
      <label className="block">Test password<input className="w-full rounded-xl border bg-background p-3 mt-1" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required disabled={!ready||busy}/></label>
      <Button type="submit" disabled={!ready||busy}>{busy?'Signing in…':'Sign in to Sandbox'}</Button>
    </form>}
    {snapshot && <section className="rounded-2xl border border-primary/30 p-5 space-y-2"><h2 className="font-bold capitalize">Server test plan: {snapshot.plan}</h2>
      <p>{snapshot.allowance?.mode === 'monthly' ? `${snapshot.allowance.included} included · ${snapshot.allowance.purchased} test pack questions` : 'AI usage remains disabled in this test environment.'}</p>
      <p className="text-xs text-muted-foreground">Only Apple-verified purchases change this test plan.</p></section>}
    {signedIn && <><div className="space-y-3">{prices.map(p=><div key={p.id} className="rounded-2xl border border-border p-4"><h2 className="font-bold">{p.name}</h2>
      {p.monthlyEquivalent?<><p className="text-3xl font-bold">{p.monthlyEquivalent}<span className="text-sm font-normal"> / month equivalent</span></p><p>{p.price} billed yearly</p></>:<p>{p.price} / month</p>}
      <Button className="mt-3 w-full" disabled={busy||!appleReady} onClick={()=>void buy(p.id)}>Test {p.id.endsWith('.annual')?'Annual':'Monthly'} purchase</Button></div>)}</div>
      <div className="flex flex-wrap gap-3"><Button variant="outline" disabled={busy||!appleReady} onClick={()=>void run(()=>sync(true))}>Restore Sandbox purchases</Button>
        <Button variant="outline" disabled={busy} onClick={()=>void run(()=>appleReady?sync(false):readSnapshot())}>Refresh server plan</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>void run(async()=>{account.current=null; await db.current!.auth.signOut({scope:'local'});setSignedIn(false);setSnapshot(null);setMessage('Signed out of the isolated test account.');})}>Sign out of Sandbox</Button></div></>}
  </main>;
}
