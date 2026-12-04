import { beforeEach, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ getSession: vi.fn(), signInAnonymously: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth } }));
import { startGuestSession } from '../src/lib/guest-session';
beforeEach(() => { vi.resetAllMocks(); auth.getSession.mockResolvedValue({ data: { session: null }, error: null }); });
it('creates one guest session without collecting credentials, even on repeated taps', async () => {
  let resolve!: (value: unknown) => void;
  auth.signInAnonymously.mockImplementation(() => new Promise(r => { resolve = r; }));
  const a = startGuestSession(), b = startGuestSession();
  await Promise.resolve();
  expect(auth.signInAnonymously).toHaveBeenCalledTimes(1);
  expect(auth.signInAnonymously).toHaveBeenCalledWith({ options: { data: { cinegeek_onboarding_version: 0 } } });
  resolve({ data: { session: { user: { id: 'guest' } } }, error: null });
  expect(await a).toBe('guest'); expect(await b).toBe('guest');
});
it.each([true, false])('reuses the saved session (guest=%s) without creating another identity', async is_anonymous => {
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: 'saved', is_anonymous } } }, error: null });
  expect(await startGuestSession()).toBe('saved'); expect(auth.signInAnonymously).not.toHaveBeenCalled();
});
it('retries a failed guest start without fabricating a session or free XP', async () => {
  auth.signInAnonymously.mockResolvedValueOnce({ error: Error('offline'), data: {} })
    .mockResolvedValueOnce({ data: { session: { user: { id: 'retry' } } } });
  await expect(startGuestSession()).rejects.toThrow('offline');
  expect(await startGuestSession()).toBe('retry');
});
