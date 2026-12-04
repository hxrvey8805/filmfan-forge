// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Home from '../src/pages/Home';
const state = vi.hoisted(() => ({ viewer: null as null | { id: string; is_anonymous: boolean }, begin: vi.fn() }));
vi.mock('@/hooks/use-viewer-session', () => ({ useViewerSession: () => state.viewer }));
vi.mock('@/lib/guest-session', () => ({ startGuestSession: state.begin }));
vi.mock('@/components/GeekAvatar', () => ({ GeekAvatar: () => <span /> }));
const open = () => render(<MemoryRouter><Routes><Route path="/" element={<Home />} /><Route path="/onboarding" element={<h1>Choose your title</h1>} /><Route path="/dashboard" element={<h1>Your library</h1>} /></Routes></MemoryRouter>);
beforeEach(() => { state.viewer = null; vi.resetAllMocks(); });
afterEach(cleanup);
it('opens onboarding with no registration fields, retaining optional sign-in', async () => {
  state.begin.mockResolvedValue('guest'); open();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('No account needed.')).toBeTruthy();
  expect(screen.getByRole('link', { name: /Already have an account/ }).getAttribute('href')).toBe('/auth');
  fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
  await screen.findByRole('heading', { name: 'Choose your title' });
});
it('retains a retry action when guest connection fails', async () => {
  state.begin.mockRejectedValue(Error('offline')); open();
  fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
  await screen.findByRole('alert');
  await waitFor(() => expect((screen.getByRole('button', { name: 'Get started' }) as HTMLButtonElement).disabled).toBe(false));
});
it.each([true, false])('returns saved guest/account to its library (guest=%s)', is_anonymous => {
  state.viewer = { id: 'saved', is_anonymous }; open(); expect(screen.getByRole('heading', { name: 'Your library' })).toBeTruthy();
});
