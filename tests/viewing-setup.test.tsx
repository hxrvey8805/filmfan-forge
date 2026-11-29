// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import TitleDetailModal from '../src/components/TitleDetailModal';
import { GeekViewer } from '../src/hooks/use-geek-outfit';
import { saveBookmark } from '../src/lib/viewing-bookmark';

const mock = vi.hoisted(() => ({ invoke: vi.fn(), useCompanion: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: mock.invoke }, auth: { getUser: async () => ({ data: { user: null } }) },
} }));
vi.mock('@/hooks/use-companion', () => ({ useCompanion: mock.useCompanion }));
vi.mock('@/hooks/use-question-allowance', () => ({ useQuestionAllowance: () => ({ plan: 'free', included: 0, purchased: 0 }) }));
vi.mock('@/components/GeekWardrobe', () => ({ GeekWardrobe: () => null }));
vi.mock('@/components/FocusRoom', () => ({ FocusRoom: ({ setup }: { setup: (options: null, preparing: boolean) => React.ReactNode }) => setup(null, false) }));

const title = { id: 60574, title: 'Peaky Blinders', type: 'tv' as const, posterPath: '' };
const position = { tmdbId: title.id, mediaType: 'tv' as const, seasonNumber: 3, episodeNumber: 5, seconds: 907 };
const show = () => render(<MemoryRouter><GeekViewer.Provider value="setup-test">
  <TitleDetailModal title={title} open onOpenChange={() => {}} />
</GeekViewer.Provider></MemoryRouter>);
const reply = (body: { season?: number; episodeNumber?: number }) => ({ error: null, data: body.episodeNumber ? { runtime: 56 }
  : body.season ? { episodes: [1, 2, 3, 4, 5, 6].map(episodeNumber => ({ episodeNumber, name: 'Not shown' })) }
  : { seasons: [1, 2, 3, 4, 5, 6].map(seasonNumber => ({ seasonNumber, name: `Series ${seasonNumber}` })) } });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  mock.useCompanion.mockReturnValue({ ask: vi.fn(), messages: [], isLoading: false, historyError: null });
  saveBookmark('setup-test', position);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('shows the exact saved season and episode while catalogue requests are pending', async () => {
  mock.invoke.mockImplementation(() => new Promise(() => {}));
  await act(async () => { show(); });
  expect(screen.getByRole('combobox', { name: 'Season' }).textContent).toContain('Season 3');
  expect(screen.getByRole('combobox', { name: 'Episode' }).textContent).toContain('Episode 5');
  expect((screen.getByRole('combobox', { name: 'Season' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Loading episode choices…')).toBeTruthy();
  expect(mock.useCompanion).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Your position')).toBeNull();
});

it('recovers from failed catalogue requests without changing the saved episode', async () => {
  mock.invoke.mockResolvedValue({ data: null, error: new Error('Network unavailable') });
  await act(async () => { show(); });
  expect(screen.getByText('Episode choices couldn’t load. Your selection is unchanged.')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Episode' }).textContent).toContain('Episode 5');
  mock.invoke.mockImplementation((_name, { body }) => Promise.resolve(reply(body)));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect((screen.getByRole('combobox', { name: 'Season' }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole('combobox', { name: 'Episode' }) as HTMLButtonElement).disabled).toBe(false);
  expect(mock.useCompanion).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Your position')).toBeNull();
  expect(JSON.parse(localStorage.getItem('cinegeek.position.v1.setup-test.tv.60574')!).position).toEqual(position);
});

it('makes a stalled request retryable and ignores its eventual stale result', async () => {
  vi.useFakeTimers();
  let finishOld!: (response: unknown) => void;
  mock.invoke.mockImplementation((_name, { body }) => body.season ? Promise.resolve(reply(body))
    : new Promise(resolve => { finishOld = resolve; }));
  await act(async () => { show(); });
  await act(async () => { vi.advanceTimersByTime(15000); });
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  mock.invoke.mockImplementation((_name, { body }) => Promise.resolve(reply(body)));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
  await act(async () => { finishOld({ data: { seasons: [] }, error: null }); });
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect((screen.getByRole('combobox', { name: 'Season' }) as HTMLButtonElement).disabled).toBe(false);
  expect(mock.useCompanion).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Your position')).toBeNull();
});

it.each([null, { seasons: [], episodes: [] }, { runtime: 56 }])('does not show an empty menu for a missing catalogue payload: %j', async data => {
  mock.invoke.mockResolvedValue({ data, error: null });
  await act(async () => { show(); });
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect((screen.getByRole('combobox', { name: 'Season' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('combobox', { name: 'Season' }).textContent).toContain('Season 3');
  expect(screen.getByRole('combobox', { name: 'Episode' }).textContent).toContain('Episode 5');
  expect(mock.useCompanion).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Your position')).toBeNull();
});
