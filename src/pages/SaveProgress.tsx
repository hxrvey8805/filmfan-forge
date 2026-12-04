import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useViewerSession } from '@/hooks/use-viewer-session';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import './account.css';

// Attach credentials to the existing guest UUID: lists, XP, collectibles and
// verified purchases never move to another identity during conversion.
export default function SaveProgress() {
  const viewer = useViewerSession(), navigate = useNavigate();
  const [email, setEmail] = useState(viewer?.email ?? '');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!viewer) return <Navigate to="/" replace />;
  if (!viewer.is_anonymous && !viewer.user_metadata?.cinegeek_guest_conversion) return <Navigate to="/dashboard?tab=profile" replace />;
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (busy || !viewer) return;
    const owner = viewer.id; setBusy(true); setError('');
    try {
      const current = await supabase.auth.getUser();
      if (current.error || current.data.user?.id !== owner) throw Error('Your session changed. Reopen this page.');
      let user = current.data.user;
      if (user.is_anonymous && !sent) {
        const linked = await supabase.auth.updateUser({ email: email.trim(), data: { cinegeek_guest_conversion: true } });
        if (linked.error) throw Error('Couldn’t link that email. If you already have an account, use Sign in instead.');
        user = linked.data.user; setSent(true);
      }
      if (user.is_anonymous) {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.error || refreshed.data.user?.id !== owner) throw Error('Couldn’t refresh your session. Try again.');
        user = refreshed.data.user;
        if (user.is_anonymous) { setError('Open the confirmation email, then return here to finish saving your account.'); return; }
      }
      const session = await supabase.auth.getSession();
      if (session.error || session.data.session?.user.id !== owner || user.id !== owner) {
        throw Error('Your session changed. Reopen this page.');
      }
      const updated = await supabase.auth.updateUser({ password, data: { cinegeek_guest_conversion: false } });
      if (updated.error || updated.data.user?.id !== owner) throw Error('Couldn’t save your password. Please try again.');
      setPassword(''); navigate('/dashboard?tab=profile', { replace: true });
    } catch (e) { setError(e instanceof Error ? e.message : 'Couldn’t save your account. Please try again.'); }
    finally { setBusy(false); }
  }
  return <main className="account-page"><Link className="account-back" to="/dashboard?tab=profile">← Back to CineGeek</Link>
    <header><p className="eyebrow">Your cinema journey</p><h1>Keep your progress</h1><p>Add an email and password to back up your library, XP and collection and sign in on another device. This is optional.</p></header>
    <form onSubmit={save} className="account-card account-form">
      <Label htmlFor="save-email">Email</Label><Input id="save-email" type="email" autoComplete="email" required value={email} disabled={busy || sent} onChange={e => setEmail(e.target.value)} />
      <Label htmlFor="save-password">Choose a password</Label><Input id="save-password" type="password" autoComplete="new-password" required minLength={8} value={password} disabled={busy} onChange={e => setPassword(e.target.value)} />
      {error && <p role="alert" className="account-error">{error}</p>}
      <Button disabled={busy}>{busy ? 'Saving…' : sent ? 'Finish saving account' : 'Save my progress'}</Button>
      <Link to="/dashboard?tab=profile">Keep using CineGeek as a guest</Link>
      <p className="text-sm text-muted-foreground">Already have an account? Signing in opens that account’s library. Create an account above to keep this guest progress.</p><Link to="/auth">Sign in to an existing account</Link>
    </form>
  </main>;
}
