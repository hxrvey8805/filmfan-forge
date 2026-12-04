// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Onboarding from '../src/pages/Onboarding';
import Home from '../src/pages/Home';
import { NewAccountGate } from '../src/components/NewAccountGate';
import { ONBOARDING_KEY, ONBOARDING_PICKS, onboardingDraftKey, readOnboardingDraft, writeOnboardingDraft } from '../src/lib/onboarding';
const state = vi.hoisted(() => ({ viewer: { id: 'owner', is_anonymous: false, user_metadata: {} as Record<string, unknown> }, invoke: vi.fn(), complete: vi.fn(), begin: vi.fn() }));
vi.mock('@/hooks/use-viewer-session', () => ({ useViewerSession: () => state.viewer }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: state.invoke } } }));
vi.mock('@/hooks/use-apple-purchases', () => ({ useApplePurchases: () => ({ ready: {sales: false, restore: false}, prices: [], busy: false, environment: null, message: '' }) }));
vi.mock('@/lib/onboarding-service', () => ({ completeOnboarding: state.complete }));
vi.mock('@/lib/guest-session', () => ({ startGuestSession: state.begin }));
vi.mock('@/components/GeekAvatar', () => ({ GeekAvatar: ({ look }: { look: string }) => <span data-outfit={look} aria-hidden="true" /> }));
function open(path = '/onboarding') {
  return render(<MemoryRouter initialEntries={[path]}><NewAccountGate><Routes>
    <Route path="/" element={<Home />} />
    <Route path="/auth" element={<h1>Existing account sign-in</h1>} />
    <Route path="/onboarding" element={<Onboarding />} />
    <Route path="/dashboard" element={<p>Watching library</p>} />
  </Routes></NewAccountGate></MemoryRouter>);
}
beforeEach(() => {
  localStorage.clear(); vi.resetAllMocks(); window.scrollTo = vi.fn();
  state.viewer = { id: 'owner', is_anonymous: false, user_metadata: { [ONBOARDING_KEY]: 0 } };
  state.begin.mockResolvedValue('owner');
  state.complete.mockImplementation(async () => { state.viewer.user_metadata = { [ONBOARDING_KEY]: 1 }; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('routes new sign-ins to onboarding while existing accounts keep their Home', () => {
  open('/dashboard'); expect(screen.getByRole('heading', { name: /What are you watching/ })).toBeTruthy();
  cleanup(); state.viewer.user_metadata = {}; open('/dashboard');
  expect(screen.getByText('Watching library')).toBeTruthy();
});
it('lets a guest return to welcome and sign in without clearing or completing their draft', () => {
  state.viewer.is_anonymous = true; open();
  fireEvent.click(screen.getByRole('button', { name: 'Select The Batman' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to welcome' }));
  expect(screen.getByRole('button', { name: 'Get started' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'Already have an account? Sign in' }));
  expect(screen.getByRole('heading', { name: 'Existing account sign-in' })).toBeTruthy();
  expect(readOnboardingDraft('owner').titles).toEqual([ONBOARDING_PICKS[1]]);
  expect(state.viewer.id).toBe('owner');
  expect(state.complete).not.toHaveBeenCalled();
  expect(state.begin).not.toHaveBeenCalled();
});
it('resumes the same guest picks after returning to welcome and choosing Get started again', async () => {
  state.viewer.is_anonymous = true; open();
  fireEvent.click(screen.getByRole('button', { name: 'Select Gladiator' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to welcome' }));
  fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
  await screen.findByRole('heading', { name: /What are you watching/ });
  expect(screen.getByRole('button', { name: 'Select Gladiator' }).getAttribute('aria-pressed')).toBe('true');
  expect(state.begin).toHaveBeenCalledTimes(1);
  expect(state.complete).not.toHaveBeenCalled();
});
it('offers direct existing-account sign-in from the first guest step', () => {
  state.viewer.is_anonymous = true; open();
  fireEvent.click(screen.getByRole('link', { name: 'Already have an account? Sign in' }));
  expect(screen.getByRole('heading', { name: 'Existing account sign-in' })).toBeTruthy();
  expect(state.complete).not.toHaveBeenCalled();
});
it('keeps three picks on back navigation and offers three explicitly labelled Geek previews', () => {
  open();
  for (const t of ONBOARDING_PICKS.slice(0, 4)) fireEvent.click(screen.getByRole('button', { name: `Select ${t.title}` }));
  expect(screen.getByRole('status').textContent).toMatch(/Three is a great start/);
  fireEvent.click(screen.getByRole('button', { name: /Continue with 3 picks/ }));
  expect(screen.getByText('Your Classic Geek is included for free.')).toBeTruthy();
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  expect(screen.getByRole('radio', { name: 'Pulp Geek Pro preview' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Spider-Geek Pro preview' })).toBeTruthy();
  expect(state.invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Previous step' }));
  expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(3);
});
it('walks through all five steps with visual demos and finishes Free without reward or billing calls', async () => {
  open();
  expect(screen.getByRole('progressbar').getAttribute('aria-valuemax')).toBe('5');
  fireEvent.click(screen.getByRole('button', { name: 'Select The Batman' }));
  fireEvent.click(screen.getByRole('button', { name: /Continue with 1 pick/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Meet your Focus Room' }));
  expect(screen.getByText('The Batman')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try Focus' }));
  expect(screen.getByText('Lights down. Movie time.')).toBeTruthy();
  expect(document.querySelector('.onboarding-room')?.getAttribute('data-session')).toBe('active');
  fireEvent.click(screen.getByRole('button', { name: 'See what you can earn' }));
  expect(screen.getByRole('group', { name: 'Focus reward examples' }).textContent).toMatch(/45-minute episode.*\+45 XP.*120-minute movie.*\+120 XP/);
  expect(screen.getByText(/distracting apps stay blocked, even during breaks/)).toBeTruthy();
  expect(screen.getByText('Focus complete')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /completed session|Replay example/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'How Focus XP works' }));
  expect(screen.getByText(/video playback isn’t checked/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close reward details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue', exact: true }));
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('5');
  expect(state.invoke).not.toHaveBeenCalled(); expect(state.complete).not.toHaveBeenCalled();
  expect(Object.keys(localStorage)).toEqual([onboardingDraftKey('owner')]);
  fireEvent.click(screen.getByRole('button', { name: 'Continue with Free' }));
  expect(await screen.findByText('Watching library')).toBeTruthy();
  expect(state.complete).toHaveBeenCalledExactlyOnceWith('owner', [ONBOARDING_PICKS[1]]);
  expect(localStorage.getItem(onboardingDraftKey('owner'))).toBeNull();
});
it('runs and resets only the local Focus preview timer, and cleans it up when leaving', () => {
  vi.useFakeTimers();
  writeOnboardingDraft('owner', { step: 2, titles: [], plan: 'annual' }); open();
  fireEvent.click(screen.getByRole('button', { name: 'Try Focus' }));
  act(() => { vi.advanceTimersByTime(3000); });
  expect(screen.getByText('00:03')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reset preview' }));
  expect(screen.getByText('00:00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try Focus' }));
  fireEvent.click(screen.getByRole('button', { name: 'See what you can earn' }));
  act(() => { vi.advanceTimersByTime(3000); });
  fireEvent.click(screen.getByRole('button', { name: 'Previous step' }));
  expect(screen.getByText('00:00')).toBeTruthy();
  expect(state.invoke).not.toHaveBeenCalled();
});
it('resumes the new final step and chosen plan without replaying previous steps', () => {
  writeOnboardingDraft('owner', { step: 4, titles: [ONBOARDING_PICKS[2]], plan: 'monthly' }); open();
  expect((screen.getByRole('radio', { name: /Monthly Pro/ }) as HTMLInputElement).checked).toBe(true);
  expect(readOnboardingDraft('owner')).toMatchObject({ step: 4, titles: [ONBOARDING_PICKS[2]], plan: 'monthly' });
});
it('shows the featured annual price, lets the user compare, and never charges from the preview', () => {
  writeOnboardingDraft('owner', { step: 4, titles: [], plan: 'annual' }); open();
  expect((screen.getByRole('radio', { name: /Annual Pro/ }) as HTMLInputElement).checked).toBe(true);
  expect(document.querySelector('.annual-plan .onboarding-price strong')?.textContent).toMatch(/USD\s49.99/);
  expect(screen.getByText('Equivalent to USD 4.17 / month')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /Monthly Pro/ }));
  fireEvent.click(screen.getByRole('button', { name: /Choose Monthly Pro/ }));
  expect((screen.getByRole('button', { name: /Choose Monthly Pro/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/Subscribe in CineGeek on your iPhone or iPad/)).toBeTruthy();
  expect(state.invoke).not.toHaveBeenCalled(); expect(state.complete).not.toHaveBeenCalled();
});
it('preserves selections after a save error and completes through the Free path on retry', async () => {
  writeOnboardingDraft('owner', { step: 4, titles: [ONBOARDING_PICKS[0]], plan: 'annual' });
  state.complete.mockRejectedValueOnce(Error('offline')); open();
  fireEvent.click(screen.getByRole('button', { name: 'Continue with Free' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Continue with Free' }));
  expect(await screen.findByText('Watching library')).toBeTruthy();
  expect(state.complete).toHaveBeenLastCalledWith('owner', [ONBOARDING_PICKS[0]]);
});
it('ignores stale catalogue responses when the search changes', async () => {
  writeOnboardingDraft('owner', { step: 0, titles: [], plan: 'annual' });
  let resolveOld!: (value: unknown) => void;
  state.invoke.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
  state.invoke.mockResolvedValueOnce({ data: { results: [ONBOARDING_PICKS[2]] }, error: null }); open();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Batman' } });
  await waitFor(() => expect(state.invoke).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Gladiator' } });
  expect(await screen.findByRole('button', { name: 'Select Gladiator' })).toBeTruthy();
  resolveOld({ data: { results: [ONBOARDING_PICKS[1]] }, error: null });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Select The Batman' })).toBeNull());
});

it.each(['pulp', 'spider'] as const)('carries the %s preview through the tour and resume, but does not equip or grant it', async look => {
  writeOnboardingDraft('owner', {step: 1, titles: [], plan: 'monthly'}); open();
  fireEvent.click(screen.getByRole('radio', {name: look === 'pulp' ? 'Pulp Geek Pro preview' : 'Spider-Geek Pro preview'}));
  expect(screen.getByText('Premium preview · unlock with Pro')).toBeTruthy();
  expect(document.querySelector('.onboarding-chosen-geek [data-outfit]')?.getAttribute('data-outfit')).toBe(look);
  cleanup(); open();
  expect(readOnboardingDraft('owner').previewGeek).toBe(look);
  fireEvent.click(screen.getByRole('button', {name: 'Meet your Focus Room'}));
  expect(document.querySelector('.onboarding-room [data-outfit]')?.getAttribute('data-outfit')).toBe(look);
  fireEvent.click(screen.getByRole('button', {name: 'See what you can earn'}));
  expect(screen.getByText('Play the Arcade to earn even more rewards.')).toBeTruthy();
  expect(screen.getByText(/claim your fixed reward/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Continue', exact: true}));
  expect(document.querySelector('.onboarding-pro-art [data-outfit]')?.getAttribute('data-outfit')).toBe(look);
  expect((screen.getByRole('radio', {name: /Monthly Pro/}) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText(/Free includes tracking, Focus XP/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Continue with Free'}));
  await screen.findByText('Watching library');
  expect(state.complete).toHaveBeenCalledExactlyOnceWith('owner', []);
  expect(state.invoke).not.toHaveBeenCalled();
  expect(Object.keys(localStorage)).toEqual([]);
});
