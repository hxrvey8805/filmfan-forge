import type { ReactNode } from 'react';
import { Check, ChevronDown, Crown, Glasses } from 'lucide-react';
import type { ProAccess } from '@/lib/pro-access';
import type { QuestionAllowance } from '@/lib/question-allowance';
import { PRO_PREVIEW, formatPlanPrice, annualSavingPercent } from '@/lib/onboarding';
import './your-plan.css';

export function PlanSummary({ access, allowance }: { access: ProAccess | null; allowance?: QuestionAllowance }) {
  const pro = access && access.plan !== 'free';
  const name = !access ? 'Checking your plan…' : access.plan === 'annual' ? 'Annual Pro' : access.plan === 'monthly' ? 'Monthly Pro' : 'Free';
  const benefits = !access ? [] : pro ? [
    'AI-powered Smart Lists', 'Unlimited actor games', 'Earn XP from completed Focus sessions',
    'Daily spin after your first eligible win',
    access.plan === 'annual' ? 'All Geek skins, including new releases' : 'Unlock Geek skins with XP or reward spins',
  ] : ['Manual movie & TV lists', 'Focus with Arcade Geek', 'One actor game each day', 'Earn XP for collectibles'];
  return <>
    <h2 id="your-plan-heading" className="plan-page-title">Your Plan</h2>
    <section className={`plan-membership${pro ? ' plan-membership-pro' : ''}`} aria-label="Current membership">
      <div className="plan-membership-top">
        <div><p className="plan-eyebrow">Current membership</p><h3>{name}</h3></div>
        <span className="plan-emblem" aria-hidden="true">{pro ? <Crown /> : <Glasses />}</span>
      </div>
      {access && <p className="plan-membership-caption">{access.plan === 'annual' ? 'The full Geek wardrobe is yours.' : access.plan === 'monthly' ? 'More ways to watch, play and discover.' : 'Your lists. Your Geek. Your next watch.'}</p>}
      {!access && <p role="status" className="plan-muted">Your plan is unavailable right now. Paid features stay locked until it’s confirmed.</p>}
    </section>
    <div className="plan-details-group">
      {access && <details className="plan-disclosure">
        <summary>Plan benefits<ChevronDown size={17} aria-hidden="true" /></summary>
        <div className="plan-disclosure-body">
          <ul className="plan-benefits">{benefits.map(benefit => <li key={benefit}><Check size={15} aria-hidden="true" /><span>{benefit}</span></li>)}</ul>
          {access.badges.length > 0 && <div className="plan-badges" aria-label="Your badges">{access.badges.map(badge => <span key={badge}>{badge.replace(/_/g, ' ')}</span>)}</div>}
        </div>
      </details>}

    </div>
  </>;
}

export function PlanComparison({ access, children }: { access: ProAccess | null; children: ReactNode }) {
  return <details key={access?.plan ?? 'unknown'} className="plan-comparison plan-disclosure" open={!access || access.plan === 'free'}>
    <summary>{access?.plan === 'free' ? 'Explore Pro' : 'Compare plans'}<ChevronDown size={17} aria-hidden="true" /></summary>
    <div className="plan-comparison-body"><p className="plan-comparison-intro">Both plans include Smart Lists, unlimited games and more ways to customise your Geek.</p>{children}</div>
  </details>;
}

export function PlanPrices({ monthlyAction, annualAction, monthlyPrice, annualPrice, annualMonthlyPrice, showSaving = true }: {
  monthlyAction: ReactNode; annualAction: ReactNode; monthlyPrice?: string; annualPrice?: string; annualMonthlyPrice?: string; showSaving?: boolean;
}) {
  return <div className="plan-options">
    <section className="plan-option plan-option-annual" aria-label="Annual Pro option">
      <div className="plan-option-heading"><h3>Annual Pro</h3><span>{showSaving ? `SAVE ${annualSavingPercent}%` : 'ALL SKINS'}</span></div>
      <p className="plan-price"><strong>{annualMonthlyPrice ?? formatPlanPrice(PRO_PREVIEW.annualCents / 12)}</strong><span>/ month</span></p>
      <p className="plan-price-note">Monthly equivalent · <strong>{annualPrice ?? formatPlanPrice(PRO_PREVIEW.annualCents)} billed yearly</strong></p>
      <p className="plan-option-extra">Every Geek skin while subscribed, including new releases.</p>
      {annualAction}
    </section>
    <section className="plan-option" aria-label="Monthly Pro option">
      <div className="plan-option-heading"><h3>Monthly Pro</h3></div>
      <p className="plan-price"><strong>{monthlyPrice ?? formatPlanPrice(PRO_PREVIEW.monthlyCents)}</strong><span>/ month</span></p>
      <p className="plan-price-note">Billed monthly</p>
      <p className="plan-option-extra">Unlock Geek skins as you play.</p>
      {monthlyAction}
    </section>
  </div>;
}
