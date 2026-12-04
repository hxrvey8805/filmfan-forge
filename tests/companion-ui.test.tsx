// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanionTimestamp } from '../src/components/CompanionTimestamp';
import { CompanionAnswer } from '../src/components/CompanionAnswer';
import TitleDetailModal from '../src/components/TitleDetailModal';
import { GeekViewer } from '../src/hooks/use-geek-outfit';

const mock = vi.hoisted(() => ({ invoke: vi.fn(), useCompanion: vi.fn(() => ({ ask: vi.fn(), messages: [], isLoading: false, historyError: null })) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: null } }),
    onAuthStateChange: () => ({data:{subscription:{unsubscribe(){}}}}) },
  rpc: async () => ({data:{mode:'beta'},error:null}),
  functions: { invoke: mock.invoke },
} }));
vi.mock('@/hooks/use-companion', () => ({ useCompanion: mock.useCompanion }));
// Exercise the app's state and input behaviour without Radix portal/pointer internals.
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/slider', () => ({ Slider: () => <div /> }));
vi.mock('@/components/ui/select', () => ({
  Select: ({ children, value, onValueChange }: { children: React.ReactNode; value: string; onValueChange: (value: string) => void }) =>
    <select value={value} onChange={event => onValueChange(event.target.value)}><option value="" />{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: React.ReactNode; value: string }) => <option value={value}>{children}</option>,
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

function Timer({ maxMinutes = 120 }) {
  const [time, setTime] = useState([0]);
  const [valid, setValid] = useState(true);
  return <>
    <CompanionTimestamp minutes={time[0]} maxMinutes={maxMinutes} onChange={setTime} onValidityChange={setValid} />
    <output>{Math.round(time[0] * 60)}</output><button disabled={!valid}>Ask</button>
  </>;
}
function pendingRuntime() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
const movie = { id: 1, type: 'movie' as const, title: 'First Film', posterPath: '' };
const modal = (title = movie) => <MemoryRouter><TitleDetailModal title={title} open onOpenChange={() => {}} /></MemoryRouter>;

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const enterChat = () => { click('Enter room'); click('Open chat history'); };

describe('retained timestamp and answer utilities', () => {
  it('shows limited caption context as literal text with no question or coin charge', () => {
    const answer = 'I couldn’t verify a full explanation.\n[00:04:57] <script>Fictional dialogue</script>';
    const view = render(<CompanionAnswer message={{ id: 'limited', question: 'What is happening?', answer,
      context: '', timestamp: '00:05:00', position_seconds: 300, companion_version: 3, title_id: 1,
      media_type: 'movie', season_number: null, episode_number: null, created_at: '2026-10-16T10:00:00Z',
      answer_status: 'insufficient_evidence', evidence: [{ id: 'recent', label: '00:04:57–00:04:59', start: 297, end: 299 }] }} />);
    expect(view.container.querySelector('script')).toBeNull();
    expect(view.container.textContent).toContain('<script>Fictional dialogue</script>');
    expect(screen.getByText('No question used.')).toBeTruthy();
    expect(screen.getByText('Sources')).toBeTruthy();
  });
  it('retains exact seconds, rewinds to zero, and prevents submitting malformed times', () => {
    render(<Timer />);
    const input = screen.getByLabelText('Your position');
    fireEvent.change(input, { target: { value: '23:17' } });
    expect(screen.getByRole('status').textContent).toBe('1397');
    fireEvent.change(input, { target: { value: '00:00:00' } });
    expect(screen.getByRole('status').textContent).toBe('0');
    fireEvent.change(input, { target: { value: '00:99' } });
    expect((screen.getByText('Ask') as HTMLButtonElement).disabled).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });
  it('clamps ten-second adjustments to the runtime and disables them during invalid edits', () => {
    render(<Timer maxMinutes={1} />);
    const input = screen.getByLabelText('Your position') as HTMLInputElement;
    const rewind = screen.getByRole('button', { name: 'Rewind 10 seconds' }) as HTMLButtonElement;
    const advance = screen.getByRole('button', { name: 'Advance 10 seconds' }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: '00:05' } });
    fireEvent.click(rewind);
    expect(input.value).toBe('00:00:00');
    expect(rewind.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '00:55' } });
    fireEvent.click(advance);
    expect(input.value).toBe('00:01:00');
    expect(advance.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '00:99' } });
    expect(rewind.disabled && advance.disabled).toBe(true);
  });
  it('keeps an invalid edit invalid if runtime metadata arrives later', () => {
    const view = render(<Timer />);
    fireEvent.change(screen.getByLabelText('Your position'), { target: { value: 'not a time' } });
    view.rerender(<Timer maxMinutes={90} />);
    expect((screen.getByText('Ask') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Your position') as HTMLInputElement).value).toBe('not a time');
  });
  it('requires correction if a late runtime is shorter than the entered position', () => {
    const view = render(<Timer />);
    fireEvent.change(screen.getByLabelText('Your position'), { target: { value: '01:00:00' } });
    view.rerender(<Timer maxMinutes={45} />);
    expect((screen.getByText('Ask') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Focus-only public room',()=>{
 it('shows the verified runtime and has no question input or history request',async()=>{
  mock.invoke.mockResolvedValue({data:{runtime:90},error:null});
  await act(async()=>{render(modal());});
  expect(screen.getByText('90 min')).toBeTruthy();expect(screen.getByText('90 XP')).toBeTruthy();click('Enter room');
  expect(screen.getByRole('button',{name:'Start focus'})).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();expect(screen.queryByText(/Chat with Geek/)).toBeNull();
  expect(mock.useCompanion).not.toHaveBeenCalled();expect(mock.invoke.mock.calls.every(([name])=>name==='search-content')).toBe(true);
 });
 it('ignores a delayed runtime from a different title',async()=>{
  const old=pendingRuntime(),current=pendingRuntime();mock.invoke.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const view=render(modal());view.rerender(modal({...movie,id:2,title:'Second Film'}));
  await act(async()=>current.resolve({data:{runtime:90},error:null}));
  await act(async()=>old.resolve({data:{runtime:1},error:null}));
  expect(screen.getByText('90 min')).toBeTruthy();expect(screen.getByText('90 XP')).toBeTruthy();expect(screen.queryByText('1 XP')).toBeNull();
 });
 it('requires a specific episode and resets the episode on a season change',async()=>{
  mock.invoke.mockResolvedValue({data:{runtime:45,seasons:[{seasonNumber:1,name:'Season 1'},{seasonNumber:2,name:'Season 2'}],episodes:[{episodeNumber:1,name:'First'},{episodeNumber:2,name:'Second'}]},error:null});
  await act(async()=>render(modal({...movie,type:'tv'})));
  await act(async()=>fireEvent.change(screen.getAllByRole('combobox')[0],{target:{value:'2'}}));
  expect((screen.getByRole('button',{name:'Enter room'}) as HTMLButtonElement).disabled).toBe(true);
  await act(async()=>fireEvent.change(screen.getAllByRole('combobox')[1],{target:{value:'2'}}));
  expect((screen.getByRole('button',{name:'Enter room'}) as HTMLButtonElement).disabled).toBe(false);
  expect(mock.useCompanion).not.toHaveBeenCalled();
 });
});

// These navigation tests start with app blocking already authorized and selected.
// Protection/permission transitions are exercised by watch-focus-hook tests.
vi.mock('@/hooks/use-watch-focus',()=>({useWatchFocus:()=>({
 seconds:null,running:false,protection:{authorized:true,selectiveAvailable:true,saved:2,paused:0},
 checking:false,busy:false,starting:false,error:'',recovery:false,useApps:true,canStart:true,
 reward:null,pendingEnd:null,retryResult:vi.fn(),toggleSession:vi.fn(),restoreAccess:vi.fn(),editApps:vi.fn()
})}));
