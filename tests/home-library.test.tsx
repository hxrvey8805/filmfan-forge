// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Index from '../src/pages/Index';
import { WatchingSpotlight } from '../src/components/WatchingSpotlight';
import { GeekViewer } from '../src/hooks/use-geek-outfit';
import { supabase as preview } from '../src/preview/client';

vi.mock('@/integrations/supabase/client', async () => import('../src/preview/client'));
// The carousel's geometry comes from a browser. Exercise the real shelf and poster controls here.
vi.mock('@/components/ui/carousel', () => {
  const Wrapper = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return { Carousel: Wrapper, CarouselContent: Wrapper, CarouselItem: Wrapper };
});
beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  await preview.auth.signInWithPassword();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await preview.auth.signOut();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('switches shelves without losing the title’s library action', async () => {
  render(<MemoryRouter><Index /></MemoryRouter>);
  const shelves = await screen.findByRole('tablist', { name: 'Library shelves' });
  expect(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Open Blade Runner 2049' })).toBeTruthy();
  fireEvent.mouseDown(within(shelves).getByRole('tab', { name: 'Watching' }), { button: 0 });
  const panel = screen.getByRole('tabpanel', { name: 'Watching' });
  expect(within(panel).queryByRole('button', { name: 'Open Blade Runner 2049' })).toBeNull();
  fireEvent.click(within(panel).getByRole('button', { name: 'Open Gladiator' }));
  const companion = await screen.findByRole('dialog', { name: 'Gladiator' });
  const options = within(companion).getByRole('button', { name: 'Title options' });
  fireEvent.keyDown(options, { key: 'Enter' });
  expect(await screen.findByRole('menuitem', { name: 'Mark as watched' })).toBeTruthy();
});

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', {name}));
it('opens Focus from Home without sending an AI request or reading chat history', async () => {
  const calls = vi.spyOn(preview.functions, 'invoke');
  const tables = vi.spyOn(preview, 'from');
  render(<MemoryRouter><Index /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Open Focus room for Peaky Blinders' }));
  await screen.findByText(/60 XP/);
  tap('Enter room');
  expect(screen.getByRole('button', {name:'Start focus'})).toBeTruthy();
  expect(screen.queryByLabelText('Your question')).toBeNull();
  expect(calls.mock.calls.every(([name])=>name !== 'spoiler-free-companion')).toBe(true);
  expect(tables.mock.calls.every(([name])=>name !== 'ai_conversations')).toBe(true);
});

it('keeps the saved episode when reopening Focus from Home', async () => {
  const { data: { user } } = await preview.auth.getUser();
  const home = () => <MemoryRouter><GeekViewer.Provider value={user!.id}><Index /></GeekViewer.Provider></MemoryRouter>;
  const page=render(home());
  fireEvent.click(await screen.findByRole('button', {name:'Open Focus room for Peaky Blinders'}));
  await screen.findByText(/60 XP/);
  tap('Enter room');tap('Back to viewing setup');tap('Back to your titles');
  expect(screen.getByText('Continue · S1 E1')).toBeTruthy();
  page.unmount();render(home());
  fireEvent.click(await screen.findByRole('button', {name:'Open Focus room for Peaky Blinders'}));
  expect((await screen.findByRole('combobox',{name:'Episode'})).textContent).toContain('Episode 1');
  expect(screen.queryByLabelText('Your position')).toBeNull();
});

it('opens the selected media type even if a show and a movie share an ID', () => {
  const film = { id: 5, type: 'movie' as const, title: 'Film', posterPath: '' };
  const series = { ...film, type: 'tv' as const, title: 'Series' };
  const onOpen = vi.fn();
  const onFindTitle = vi.fn();
  const view = render(<WatchingSpotlight titles={[film, series]} onOpen={onOpen} onFindTitle={onFindTitle} />);
  fireEvent.click(screen.getByRole('button', { name: /Previous currently watching/ }));
  view.rerender(<WatchingSpotlight titles={[series, film]} onOpen={onOpen} onFindTitle={onFindTitle} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open Focus room for Series' }));
  expect(onOpen).toHaveBeenLastCalledWith(series);
  view.rerender(<WatchingSpotlight titles={[film]} onOpen={onOpen} onFindTitle={onFindTitle} />);
  expect(screen.queryByRole('button', { name: /Next currently watching/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open Focus room for Film' }));
  expect(onOpen).toHaveBeenLastCalledWith(film);
  view.rerender(<WatchingSpotlight titles={[]} onOpen={onOpen} onFindTitle={onFindTitle} />);
  fireEvent.click(screen.getByRole('button', { name: 'Find your first title' }));
  expect(onFindTitle).toHaveBeenCalledOnce();
});

// These tests exercise library interactions; explicit AI consent is covered in ai-privacy-ui.
vi.mock("@/components/AIPrivacy",()=>({useAIPrivacy:()=>({ensure:async()=>true,reload:()=>{}})}));

// These navigation tests start with app blocking already authorized and selected.
// Protection/permission transitions are exercised by watch-focus-hook tests.
vi.mock('@/hooks/use-watch-focus',()=>({useWatchFocus:()=>({
 seconds:null,running:false,protection:{authorized:true,selectiveAvailable:true,saved:2,paused:0},
 checking:false,busy:false,starting:false,error:'',recovery:false,useApps:true,canStart:true,
 reward:null,pendingEnd:null,retryResult:vi.fn(),toggleSession:vi.fn(),restoreAccess:vi.fn(),editApps:vi.fn()
})}));
