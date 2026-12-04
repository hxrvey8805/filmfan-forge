import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Clapperboard, Gamepad2, LockKeyhole, Play, RotateCcw, Search, Sparkles, X, Zap } from 'lucide-react';
import { GeekAvatar } from '@/components/GeekAvatar';
import { FocusRoomScene } from '@/components/FocusRoomScene';
import { FocusRewardInfo } from '@/components/FocusRewardInfo';
import { ContentLoading } from '@/components/ContentLoading';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApplePurchases } from '@/hooks/use-apple-purchases';
import { nativePurchases } from '@/lib/storekit';
import { useViewerSession } from '@/hooks/use-viewer-session';
import { supabase } from '@/integrations/supabase/client';
import { completeOnboarding } from '@/lib/onboarding-service';
import { needsOnboarding, ONBOARDING_GEEKS, ONBOARDING_PICKS, ONBOARDING_STEPS, annualSavingPercent,
  onboardingDraftKey, onboardingSearchResults, formatPlanPrice, PRO_PREVIEW, readOnboardingDraft, titleIdentity,
  writeOnboardingDraft, type OnboardingDraft, type OnboardingTitle, type OnboardingGeek } from '@/lib/onboarding';
import './onboarding.css';
import '@/components/focus-room.css';
import '@/components/collectibles.css';

const isDesignPreview = import.meta.env.MODE === 'mobile-preview';

function Poster({ title }: { title: OnboardingTitle }) {
  const [failed, setFailed] = useState(false);
  return title.posterPath && !failed ? <img src={title.posterPath} alt="" onError={() => setFailed(true)} />
    : <span className="onboarding-poster-fallback"><Clapperboard /><span>{title.title}</span></span>;
}

// A visual rehearsal only: no Focus hook, app-blocking permission, reward RPC
// or saved outfit is involved in either onboarding demonstration.
function FocusPreview({ title, look }: { title?: OnboardingTitle; look: OnboardingGeek }) {
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setSeconds(s => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const time = `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
  return <div className="onboarding-focus-preview">
    <div className="onboarding-preview-heading"><span><Clapperboard size={15} />{title?.title ?? 'Your next watch'}</span><small>PREVIEW</small></div>
    <div className="focus-room onboarding-room" data-session={running ? 'active' : 'idle'}>
      <FocusRoomScene look={look} running={running} styleName={ONBOARDING_GEEKS.find(geek => geek.look === look)!.name} time={time} />
    </div>
    <div className="onboarding-preview-controls">
      <p role="status">{running ? 'Lights down. Movie time.' : 'Your seat is ready.'}</p>
      <button type="button" onClick={() => { setRunning(!running); setSeconds(0); }}>
        {running ? <RotateCcw size={15} /> : <Play size={15} />}{running ? 'Reset preview' : 'Try Focus'}
      </button>
    </div>
  </div>;
}

function RewardsPreview() {
  return <>
    <ol className="onboarding-reward-steps" aria-label="How to earn Focus XP">
      <li><span className="onboarding-reward-step-icon"><Clapperboard size={18} /></span><div><h2>Choose your title</h2><p>Earn 1 XP per minute of your movie or episode’s official runtime.</p></div></li>
      <li><span className="onboarding-reward-step-icon"><LockKeyhole size={18} /></span><div><h2>Stay focused</h2><p>Your timer keeps running and distracting apps stay blocked, even during breaks.</p></div></li>
      <li><span className="onboarding-reward-step-icon"><Check size={18} /></span><div><h2>Collect your XP</h2><p>Reach the runtime, then finish whenever you’re ready to claim your fixed reward.</p></div></li>
    </ol>
    <div className="onboarding-reward-example" role="group" aria-label="Focus reward examples">
      <div className="onboarding-preview-heading"><span><Check size={15} /> Focus complete</span><small>EXAMPLES</small></div>
      <div className="onboarding-reward-examples">
        <div><p>45-minute episode</p><strong><Zap size={18} />+45 <span>XP</span></strong></div>
        <div><p>120-minute movie</p><strong><Zap size={18} />+120 <span>XP</span></strong></div>
      </div>
    </div>
    <p className="onboarding-arcade-intro"><Gamepad2 size={17} />Play the Arcade to earn even more rewards.</p>
    <div className="onboarding-collection-preview">
      <div className="onboarding-skin-reward"><div><GeekAvatar look="spider" still /></div><strong>Geek skins <span className="onboarding-pro-tag">Pro</span></strong></div>
      <div className="onboarding-pack-reward">
        <div className="onboarding-mini-packs" aria-hidden="true"><div className="pack-envelope"><span className="pack-edition">DIRECTORS</span><img src="/cinegeek-glasses.svg" alt="" /></div><div className="pack-envelope"><span className="pack-edition">ACTORS</span><img src="/cinegeek-glasses.svg" alt="" /></div></div>
        <strong>Actor & director packs</strong>
      </div>
    </div>
    <div className="onboarding-reward-footnote"><span>Focus XP is included with Free.</span><FocusRewardInfo /></div>
  </>;
}

function OnboardingFlow({ owner, demo, guest }: { owner: string; demo: boolean; guest: boolean }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<OnboardingDraft>(() => readOnboardingDraft(owner));
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<OnboardingTitle[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [selectionNotice, setSelectionNotice] = useState('');
  const [verifiedPlan, setVerifiedPlan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false), alive = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const { step, titles, plan, previewGeek = 'classic' } = draft;
  const apple = useApplePurchases({enabled: !demo && step === 4});
  const monthlyPrice = apple.prices.find(p => p.id === 'app.cinegeek.mobile.pro.monthly');
  const annualPrice = apple.prices.find(p => p.id === 'app.cinegeek.mobile.pro.annual');
  // Discount comes from the same StoreKit catalogue as the localized prices.
  // Older clients without this metadata show no percentage rather than a USD claim.
  const saving = nativePurchases ? annualPrice?.annualSavingPercent : annualSavingPercent;
  const validSaving = typeof saving === 'number' && Number.isInteger(saving) && saving > 0 && saving < 100;
  const waiting = busy || apple.busy;
  async function choosePlan() {
    if (verifiedPlan) { await finish(); return; }
    if (!apple.ready.sales) { apple.retry(); return; }
    const result = await apple.purchase(plan);
    if (result === 'verified' && alive.current) { setVerifiedPlan(true); await finish(); }
  }
  async function restorePlan() {
    const result = await apple.restore();
    if (result === 'verified' && alive.current) { setVerifiedPlan(true); await finish(); }
  }
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { writeOnboardingDraft(owner, draft); }, [owner, draft]);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); window.scrollTo?.(0, 0); }, [step]);
  useEffect(() => {
    let current = true;
    setSearchError(''); setResults([]);
    if (step !== 0 || query.trim().length < 2) { setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { data, error } = await supabase.functions.invoke('search-content', { body: { query: query.trim(), type: 'both' } });
        if (error) throw error;
        if (current) setResults(onboardingSearchResults(data?.results));
      } catch { if (current) setSearchError('Couldn’t load titles. Try again, or add them later.'); }
      finally { if (current) setSearching(false); }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [query, step]);
  const go = (step: number) => { setError(''); setDraft(d => ({ ...d, step })); };
  function toggle(title: OnboardingTitle) {
    setSelectionNotice('');
    const selected = titles.some(t => titleIdentity(t) === titleIdentity(title));
    if (!selected && titles.length === 3) { setSelectionNotice('Three is a great start. Remove one to swap it.'); return; }
    setDraft(d => ({ ...d, titles: selected ? d.titles.filter(t => titleIdentity(t) !== titleIdentity(title)) : [...d.titles, title] }));
  }
  async function finish() {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      let account = owner;
      if (demo && isDesignPreview) {
        const result = await supabase.auth.signInWithPassword({ email: 'filmgeek@example.com', password: 'sample-only' });
        if (result.error || !result.data.user) throw Error('Preview session unavailable');
        account = result.data.user.id;
      }
      await completeOnboarding(account, titles);
      try { localStorage.removeItem(onboardingDraftKey(owner)); } catch { /* optional storage */ }
      if (!alive.current) return;
      navigate('/dashboard', { replace: true });
    } catch {
      if (alive.current) { setError('We couldn’t finish setting things up. Your picks are kept here—please try again.'); setBusy(false); }
    } finally { submitting.current = false; }
  }
  const displayed = query.trim().length >= 2 ? results : ONBOARDING_PICKS;
  return <main className="onboarding" data-step={step}>
    <div className="onboarding-shell">
      <header className="onboarding-top">
        {step > 0 ? <button className="onboarding-back" aria-label="Previous step" disabled={waiting} onClick={() => go(step - 1)}><ArrowLeft size={20} /></button>
          : guest ? <button type="button" className="onboarding-back" aria-label="Back to welcome" disabled={waiting} onClick={() => navigate('/')}><ArrowLeft size={20} /></button>
          : <img className="onboarding-mark" src="/cinegeek-mark.svg" alt="CineGeek" />}
        <div className="onboarding-progress" role="progressbar" aria-label="Getting started" aria-valuemin={1} aria-valuemax={ONBOARDING_STEPS.length} aria-valuenow={step + 1} aria-valuetext={`${step + 1} of ${ONBOARDING_STEPS.length}: ${ONBOARDING_STEPS[step]}`}>
          {ONBOARDING_STEPS.map((name, i) => <span key={name} data-filled={i <= step} />)}
        </div>
        <span className="onboarding-step-count">0{step + 1}<span> / 05</span></span>
      </header>

      <section className="onboarding-page" key={step} aria-labelledby="onboarding-heading">
        {step === 0 && <>
          <p className="onboarding-eyebrow">Level up your love of cinema.</p>
          <h1 ref={heading} tabIndex={-1} id="onboarding-heading">What are<br /><em>you watching?</em></h1>
          <p className="onboarding-intro">Pick up to three films or shows.<br />Your cinematic journey starts here.</p>
          <label className="onboarding-search"><Search size={18} /><input aria-label="Search movies and TV shows" placeholder="Find a film or TV show" value={query} onChange={e => setQuery(e.target.value)} /><button aria-label="Clear search" hidden={!query} onClick={() => setQuery('')}><X size={16} /></button></label>
          <div className="onboarding-picks-label"><span>{query.trim().length >= 2 ? 'Search results' : 'A few familiar faces'}</span><b>{titles.length} / 3 selected</b></div>
          {titles.length > 0 && <div className="onboarding-selected" aria-label="Your selected titles">{titles.map(t => <button key={titleIdentity(t)} aria-label={`Remove ${t.title}`} onClick={() => toggle(t)}>{t.title}<X size={12} /></button>)}</div>}
          <div role="status" className="onboarding-search-status">{selectionNotice || searchError || (searching ? 'Finding your next watch…' : query.trim().length >= 2 && !results.length ? 'No matches yet. Try another title.' : '')}</div>
          {!searching && !searchError && <div className="onboarding-poster-grid">{displayed.map(t => {
            const selected = titles.some(s => titleIdentity(s) === titleIdentity(t));
            return <button key={titleIdentity(t)} className="onboarding-poster" aria-label={`Select ${t.title}`} aria-pressed={selected} onClick={() => toggle(t)}>
              <div className="onboarding-poster-art"><Poster title={t} /><span className="onboarding-poster-check">{selected ? <Check size={14} strokeWidth={3} /> : '+'}</span><span className="onboarding-media-type">{t.type === 'tv' ? 'SERIES' : 'FILM'}</span></div>
              <strong>{t.title}</strong><small>{t.year}</small>
            </button>;
          })}</div>}
        </>}

        {step === 1 && <>
          <p className="onboarding-eyebrow">Meet your cinematic companion</p>
          <figure className="onboarding-chosen-geek">
            <div className="onboarding-geek-stage"><GeekAvatar look={previewGeek} /></div>
            <figcaption>
              <h1 ref={heading} tabIndex={-1} id="onboarding-heading">A little Geek.<br /><em>A lot of personality.</em></h1>
              <p className="onboarding-intro">Which Geek is joining you?</p>
            </figcaption>
          </figure>
          <fieldset className="onboarding-geek-previews"><legend className="sr-only">Choose a Geek to preview</legend>
            {ONBOARDING_GEEKS.map(geek => <label key={geek.look} data-selected={previewGeek === geek.look}>
              <input type="radio" name="geek-preview" value={geek.look} checked={previewGeek === geek.look} onChange={() => setDraft(d => ({ ...d, previewGeek: geek.look }))} />
              <GeekAvatar look={geek.look} still /><strong>{geek.name}</strong><span>{geek.label}</span>
              <span className="onboarding-geek-check" aria-hidden="true">{previewGeek === geek.look && <Check size={12} strokeWidth={3} />}</span>
            </label>)}
          </fieldset>
          <p className="onboarding-preview-disclosure" role="status">{previewGeek === 'classic' ? <><Check size={13} />Your Classic Geek is included for free.</> : <><LockKeyhole size={13} />Premium preview · unlock with Pro</>}</p>
        </>}

        {step === 2 && <>
          <p className="onboarding-eyebrow">Watch with your Geek</p>
          <h1 ref={heading} tabIndex={-1} id="onboarding-heading">Lights down.<br /><em>Distractions away.</em></h1>
          <p className="onboarding-intro">Block distracting apps and enjoy your favourite films and shows with your Geek.</p>
          <FocusPreview title={titles[0]} look={previewGeek} />
          <p className="onboarding-fine-print">Less scrolling. More watching.<br />Preview only · no apps are blocked here.</p>
        </>}

        {step === 3 && <>
          <p className="onboarding-eyebrow">YOUR CINEMATIC PROGRESSION.</p>
          <h1 ref={heading} tabIndex={-1} id="onboarding-heading">Watch. Focus.<br /><em>Earn.</em></h1>
          <p className="onboarding-intro">Complete Focus sessions to earn XP and unlock rewards.</p>
          <RewardsPreview />
        </>}

        {step === 4 && <>
          <div className="onboarding-pro-art" aria-hidden="true"><div className="onboarding-geek-stage"><GeekAvatar look={previewGeek} /></div><span className="onboarding-pro-pill">CINEGEEK <b>PRO</b></span></div>
          <h1 ref={heading} tabIndex={-1} id="onboarding-heading">Level up your<br /><em>love of cinema.</em></h1>
          <ul className="onboarding-pro-benefits"><li><Sparkles /> Unlock exclusive Geek skins</li><li><Check /> Create Smart Lists</li><li><Gamepad2 /> Unlimited Arcade games</li></ul>
          {apple.environment === 'Sandbox' && <p className="onboarding-plan-note" role="note">Apple Sandbox · test subscriptions · no real charges</p>}
          <fieldset className="onboarding-plans" disabled={waiting}><legend className="sr-only">Choose a Pro plan</legend>
            <label className="onboarding-plan annual-plan" data-selected={plan === 'annual'}>
              <input type="radio" name="pro-plan" value="annual" checked={plan === 'annual'} onChange={() => setDraft(d => ({ ...d, plan: 'annual' }))} />
              <div className="onboarding-plan-body"><div className="onboarding-plan-name">Annual Pro {validSaving && <span className="onboarding-saving">Save {saving}%</span>}<span className="onboarding-radio">{plan === 'annual' && <Check size={14} strokeWidth={3} />}</span></div>
                <div className="onboarding-price"><strong>{annualPrice?.price ?? (nativePurchases ? '—' : formatPlanPrice(PRO_PREVIEW.annualCents))}</strong><span> / year</span></div>
                {(!nativePurchases || annualPrice?.monthlyEquivalent) && <p className="onboarding-billing">Equivalent to {annualPrice?.monthlyEquivalent ?? formatPlanPrice(PRO_PREVIEW.annualCents / 12)} / month</p>}
                <p className="onboarding-plan-detail">Every Geek skin unlocked while subscribed</p>
              </div>
            </label>
            <label className="onboarding-plan monthly-plan" data-selected={plan === 'monthly'}>
              <input type="radio" name="pro-plan" value="monthly" checked={plan === 'monthly'} onChange={() => setDraft(d => ({ ...d, plan: 'monthly' }))} />
              <div className="onboarding-plan-body"><div className="onboarding-plan-name">Monthly Pro <span className="onboarding-radio">{plan === 'monthly' && <Check size={14} strokeWidth={3} />}</span></div>
                <div className="onboarding-price"><strong>{monthlyPrice?.price ?? (nativePurchases ? '—' : formatPlanPrice(PRO_PREVIEW.monthlyCents))}</strong><span> / month</span></div>
                <p className="onboarding-plan-detail">Unlock random skins with XP</p>
              </div>
            </label>
          </fieldset>
          <p className="onboarding-free-benefits"><Check size={14} />Free includes tracking, Focus XP and one Arcade game a day.</p>
          <p className="onboarding-plan-note">Annual Pro is billed yearly upfront. Subscriptions renew automatically until cancelled in your Apple account. No free trial.</p>
        </>}
      </section>

      <footer className="onboarding-footer">
        {error && <p className="onboarding-error" role="alert">{error}</p>}
        {step === 0 && <><button className="onboarding-primary" onClick={() => go(1)}>{titles.length ? `Continue with ${titles.length} ${titles.length === 1 ? 'pick' : 'picks'}` : 'Continue'}<ArrowRight size={19} /></button>{!titles.length && <button className="onboarding-subtle" onClick={() => go(1)}>I’ll add titles later</button>}</>}
        {step === 0 && guest && <Link className="onboarding-subtle onboarding-sign-in" to="/auth">Already have an account? Sign in</Link>}
        {step === 1 && <button className="onboarding-primary" onClick={() => go(2)}>Meet your Focus Room <ArrowRight size={19} /></button>}
        {step === 2 && <button className="onboarding-primary" onClick={() => go(3)}>See what you can earn <ArrowRight size={19} /></button>}
        {step === 3 && <button className="onboarding-primary" onClick={() => go(4)}>Continue <ArrowRight size={19} /></button>}
        {step === 4 && <><button className="onboarding-primary" disabled={waiting || (!verifiedPlan && !apple.ready.sales)} onClick={() => void choosePlan()}>{apple.loading ? 'Loading App Store prices…' : apple.busy ? 'Checking with Apple…' : verifiedPlan ? 'Continue to CineGeek' : `Choose ${plan === 'annual' ? 'Annual' : 'Monthly'} Pro`} <ArrowRight size={19} /></button>{apple.message && <p className="onboarding-plan-note" role="status">{apple.message}</p>}{apple.loadError && <p className="onboarding-plan-note" role="status">{apple.loadError} <button type="button" onClick={apple.retry} disabled={waiting || apple.loading}>Try again</button></p>}{!nativePurchases && <p className="onboarding-plan-note">Subscribe in CineGeek on your iPhone or iPad. Prices shown in USD.</p>}<div className="onboarding-secondary-actions"><button className="onboarding-subtle free-option" disabled={waiting} onClick={finish}>{busy ? 'Getting your Home ready…' : verifiedPlan ? 'Your plan is verified — continue' : 'Continue with Free'}</button><button className="onboarding-subtle" disabled={waiting || !apple.ready.restore} onClick={() => void restorePlan()}>Restore purchases</button></div></>}
        {step === 4 && <p className="onboarding-plan-note">No account required. <a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noreferrer">Terms of Use</a> · <Link to="/privacy">Privacy Policy</Link></p>}
      </footer>
    </div>

  </main>;
}

export default function Onboarding({ demo = false }: { demo?: boolean }) {
  const viewer = useViewerSession();
  if (viewer === undefined) return <ContentLoading />;
  const preview = demo && isDesignPreview;
  if (!viewer && !preview) return <Navigate to="/" replace />;
  if (viewer && !preview && !needsOnboarding(viewer)) return <Navigate to="/dashboard" replace />;
  const owner = preview ? 'design-onboarding-tour' : viewer!.id;
  return <OnboardingFlow key={owner} owner={owner} demo={preview} guest={!preview && !!viewer?.is_anonymous} />;
}
