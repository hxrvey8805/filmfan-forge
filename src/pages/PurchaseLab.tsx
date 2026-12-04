import {useCallback,useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {Button} from '@/components/ui/button';
import {nativePurchases,type StorePrice} from '@/lib/storekit';
import {emptySimulation,deliverLocalTransaction,simulationBalance,spendSimulatedPackQuestion,type PurchaseSimulation} from '@/lib/storekit-lab';
import type {StoreTransaction,StoreProductId} from '../../supabase/functions/_shared/storekit-catalog';

// Deliberately no auth session, Supabase, ProAccess or real question calls.
const TEST_ACCOUNT='00000000-0000-4000-8000-000000000001';
const KEY='cinegeek:storekit-xcode-lab:v1';
export default function PurchaseLab() {
  const ledger=useRef<PurchaseSimulation>(emptySimulation(TEST_ACCOUNT));
  const [balance,setBalance]=useState(()=>simulationBalance(ledger.current));
  const [prices,setPrices]=useState<StorePrice[]>([]),[enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState('Checking local StoreKit…');
  const inFlight=useRef(false);
  const save=useCallback((next:PurchaseSimulation)=>{
    localStorage.setItem(KEY,JSON.stringify(next));ledger.current=next;setBalance(simulationBalance(next));
  },[]);
  const accept=useCallback(async(t:StoreTransaction)=>{
    if(!nativePurchases)throw Error('An iOS test build is required.');
    await deliverLocalTransaction(t,{account:()=>TEST_ACCOUNT,load:()=>ledger.current,save,
      finish:(id,accountToken)=>nativePurchases.finish({id,accountToken})});
  },[save]);
  const sync=useCallback(async(restoring=false)=>{
    if(!nativePurchases||inFlight.current)return;
    inFlight.current=true;setBusy(true);
    try {
      const result=await nativePurchases[restoring?'restore':'history']({accountToken:TEST_ACCOUNT});
      for(const t of result.transactions)await accept(t);
      setBalance(simulationBalance(ledger.current));setMessage(restoring?'Test purchases restored.':'Test balance up to date.');
    }catch{setMessage('Could not restore the test purchases. Your saved test balance is unchanged; retry.');}
    finally {inFlight.current=false;setBusy(false);}
  },[accept]);
  useEffect(()=>{
    let active=true;let remove:(()=>Promise<void>)|undefined;
    async function start(){
      try {
        const raw=localStorage.getItem(KEY);
        if(raw){const old=JSON.parse(raw) as PurchaseSimulation;
          if(old.version!==1||old.accountToken!==TEST_ACCOUNT||!Number.isSafeInteger(old.spent)||old.spent<0)throw Error('Invalid lab data');
          // Lab data is never accepted as a receipt or entitlement by the app.
          ledger.current=old;setBalance(simulationBalance(old));}
        const status=await nativePurchases?.status();if(!active)return;
        if(!status?.enabled||status.environment!=='Xcode'){setMessage('Open the CineGeek StoreKit Lab scheme in Xcode. Real purchases are disabled.');return;}
        setPrices((await nativePurchases.products()).products);if(!active)return;
        setEnabled(true);await sync();
        const listener=await nativePurchases.addListener('transactionsChanged',()=>{if(active)void sync();});
        if(!active)await listener.remove();else remove=()=>listener.remove();
      }catch{if(active)setMessage('Local purchase testing is unavailable. No live access was changed.');}
    }
    void start();const timer=window.setInterval(()=>{if(active)setBalance(simulationBalance(ledger.current));},1000);
    return()=>{active=false;clearInterval(timer);void remove?.();};
  },[sync]);
  async function buy(productId:StoreProductId){
    if(!enabled||!nativePurchases||inFlight.current)return;
    inFlight.current=true;setBusy(true);
    try {
      const result=await nativePurchases.purchase({productId,accountToken:TEST_ACCOUNT});
      if(result.state==='purchased'&&result.transaction){await accept(result.transaction);setMessage('Test purchase saved. No real money or AI questions used.');}
      else setMessage(result.state==='pending'?'Awaiting test approval. No access granted yet.':'Test purchase cancelled.');
    }catch{setMessage('The test purchase did not complete. Restore to retry an interrupted delivery.');}
    finally {inFlight.current=false;setBusy(false);}
  }
  return <main className="min-h-screen bg-background text-foreground px-5 py-12 max-w-xl mx-auto space-y-6">
    <Link to="/dashboard" className="text-sm text-primary">Back to CineGeek</Link>
    <Link to="/apple-sandbox-lab" className="block text-sm text-primary">Open Apple Sandbox tests</Link>
    <header><p className="text-xs uppercase tracking-widest text-primary">Xcode simulation · no charges</p><h1 className="text-3xl font-bold mt-2">Purchase lab</h1><p className="text-muted-foreground mt-3">These purchases only change this test screen. Your account, XP and real AI balance stay separate.</p></header>
    <section className="rounded-2xl border border-primary/30 p-5 space-y-2"><h2 className="font-bold capitalize">Test plan: {balance.plan}</h2><p>{balance.included} included per subscription month · {balance.purchased} test pack questions</p>{balance.debt>0&&<p>{balance.debt} refunded test questions already used; future packs cover these first.</p>}</section>
    <div className="space-y-3">{prices.map(p=><div key={p.id} className="rounded-2xl border border-border p-4"><h2 className="font-bold">{p.name}</h2>{p.monthlyEquivalent?<><p className="text-3xl font-bold">{p.monthlyEquivalent}<span className="text-sm font-normal"> / month equivalent</span></p><p>{p.price} billed yearly</p></>:<p>{p.price}{p.id.endsWith('.monthly')?' / month':''}</p>}{p.id.includes('.test.')&&<p className="text-xs text-muted-foreground">Sample pack only; launch size and price are not set.</p>}<Button className="mt-3 w-full" disabled={!enabled||busy} onClick={()=>void buy(p.id)}>Simulate purchase</Button></div>)}</div>
    <div className="flex flex-wrap gap-3"><Button variant="outline" disabled={!enabled||busy} onClick={()=>void sync(true)}>Restore test purchases</Button><Button variant="outline" disabled={!enabled||busy||balance.purchased<1} onClick={()=>{try{save(spendSimulatedPackQuestion(ledger.current));setMessage('Used one simulated pack question. No AI call made.');}catch{setMessage('Unable to save the simulation.');}}}>Use one test pack question</Button></div>
    <p role="status" className="text-sm text-muted-foreground">{message}</p>
  </main>;
}
