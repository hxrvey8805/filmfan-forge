import {useEffect, useRef} from 'react';
import { ChevronRight, RotateCcw } from "lucide-react";
import { PlanSummary, PlanComparison, PlanPrices } from "./PlanDetails";
import {useApplePurchases} from '@/hooks/use-apple-purchases';
import { useProAccess } from '@/hooks/use-pro-access';
import { Link } from "react-router-dom";
import { Button } from './ui/button';
import { nativePurchases } from '@/lib/storekit';
export function YourPlan(){
  const access=useProAccess();
  const apple=useApplePurchases();
  const feedback=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(apple.message) feedback.current?.scrollIntoView?.({block:'nearest'});},[apple.message]);
  const progress=apple.busy ? apple.activity==='recover' ? 'Checking existing purchases…'
    : apple.activity==='restore' ? 'Restoring your purchases…'
    : apple.activity==='refund' ? 'Opening the Sandbox refund sheet…'
    : apple.activity==='manage' ? 'Opening Apple subscriptions…'
    : 'Waiting for Apple. Please complete or cancel the purchase sheet.' : '';
  const monthly=apple.prices.find(p=>p.id==='app.cinegeek.mobile.pro.monthly');
  const annual=apple.prices.find(p=>p.id==='app.cinegeek.mobile.pro.annual');
  return <section id="your-plan" className="your-plan" aria-labelledby="your-plan-heading">
    <PlanSummary access={access} />
    <div ref={feedback} role="status" aria-live="polite" aria-atomic="true" className="plan-feedback">
      {(progress||apple.message)&&<p>{progress||apple.message}</p>}
    </div>
    <PlanComparison access={access}>
      <PlanPrices monthlyPrice={monthly?.price ?? (nativePurchases ? '—' : undefined)} annualPrice={annual?.price ?? (nativePurchases ? '—' : undefined)} annualMonthlyPrice={annual?.monthlyEquivalent ?? (nativePurchases ? '—' : undefined)} showSaving={false}
        monthlyAction={<Button disabled={!apple.ready.sales || apple.busy} onClick={()=>void apple.purchase('monthly')}>{apple.activity==='monthly'?'Opening Apple…':apple.loading?'Loading price…':'Choose Monthly'}</Button>}
        annualAction={<Button disabled={!apple.ready.sales || apple.busy} onClick={()=>void apple.purchase('annual')}>{apple.activity==='annual'?'Opening Apple…':apple.loading?'Loading price…':'Choose Annual'}</Button>}
      />
      {apple.loadError && <div role="status" className="plan-purchase-note"><p>{apple.loadError}</p><Button variant="outline" disabled={apple.loading || apple.busy} onClick={apple.retry}>Try again</Button></div>}
      {!nativePurchases && <p className="plan-purchase-note">Subscribe in CineGeek on your iPhone or iPad. Prices above are in USD; the app shows your local App Store price.</p>}
    </PlanComparison>
    <div className="plan-management">
      {apple.environment && <button disabled={apple.busy} onClick={()=>void apple.manage()}>Manage subscription<ChevronRight size={17} aria-hidden="true" /></button>}
      <button disabled={!apple.ready.restore || apple.busy} onClick={()=>void apple.restore()}>Restore purchases<RotateCcw size={15} aria-hidden="true" /></button>
    </div>
    {apple.canTestRefund && <details className="plan-disclosure"><summary>Private Sandbox checks</summary><div className="plan-disclosure-body"><p className="mb-3">Development build only. Refunds here are simulated; no money changes hands.</p><Button variant="outline" disabled={apple.busy} onClick={()=>void apple.testRefund()}>Request Sandbox refund</Button></div></details>}
    {(import.meta.env.DEV || import.meta.env.VITE_IAP_LAB === "1") && <Link to="/purchase-lab" className="block text-sm text-primary">Open local purchase tests</Link>}
    <p className="plan-purchase-note">Annual Pro is billed yearly upfront. Monthly Pro is billed each month. Subscriptions renew automatically until cancelled in your Apple account. No free trial.</p>
    <p className="plan-purchase-note"><a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noreferrer">Terms of Use</a> · <Link to="/privacy">Privacy Policy</Link></p>
  </section>;
}
