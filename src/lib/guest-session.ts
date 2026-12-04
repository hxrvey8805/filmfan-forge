import { supabase } from '@/integrations/supabase/client';
import { ONBOARDING_KEY } from './onboarding';

// A guest has an opaque server identity for private lists, verified XP and
// receipts, but supplies no email, password or other registration details.
// Reuse the same session instead of minting another wallet on each launch.
let starting: Promise<string> | null = null;
export function startGuestSession(): Promise<string> {
  if (starting) return starting;
  starting = (async () => {
    const current = await supabase.auth.getSession();
    if (current.error) throw current.error;
    if (current.data.session) return current.data.session.user.id;
    const { data, error } = await supabase.auth.signInAnonymously({ options: { data: { [ONBOARDING_KEY]: 0 } } });
    if (error || !data.session) throw error ?? Error('Guest session unavailable');
    return data.session.user.id;
  })().finally(() => { starting = null; });
  return starting;
}
