// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PickedForYouPreview } from '../src/preview/PickedForYouPreview';
import { livePreviewRecommendations } from '../src/preview/live-recommendations';
import type { LibraryTitle } from '../src/lib/home-lists';
import { titleKey } from '../src/lib/home-lists';
import { toast } from 'sonner';
vi.mock('@/integrations/supabase/client',async()=>import('../src/preview/client'));
vi.mock('../src/preview/live-recommendations',()=>({livePreviewRecommendations:vi.fn()}));
const t=(id:number):LibraryTitle=>({id,type:'movie',title:`Film ${id}`,posterPath:''});
const batch=(start:number)=>Array.from({length:24},(_,i)=>t(start+i));
const fetcher=vi.mocked(livePreviewRecommendations);
const props={viewer:'refresh-test',favourites:[t(1)],watchlist:[],library:[t(1)],onRefresh:async()=>{},onOpen:vi.fn()};
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();HTMLElement.prototype.scrollIntoView=()=>{};});
afterEach(()=>{cleanup();localStorage.clear();vi.restoreAllMocks();});
const settle=async()=>{await act(async()=>{});};

it('requests fresh candidates when returning Home but retains all existing visible choices',async()=>{
 let fresh=100;
 fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:batch(fresh));
 const first=render(<PickedForYouPreview {...props}/>);await settle();
 const before=screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'));
 first.unmount();fresh=200;fetcher.mockClear();
 render(<PickedForYouPreview {...props}/>);await settle();
 expect(fetcher).toHaveBeenCalledTimes(2);
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
});

it('does not refresh on app/window returns or replace visible picks',async()=>{
 let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:batch(100));
 render(<PickedForYouPreview {...props}/>);await settle();fetcher.mockClear();
 now+=59_000;fireEvent.focus(window);await settle();expect(fetcher).not.toHaveBeenCalled();
 now+=2_000;fireEvent.focus(window);fireEvent(document,new Event('visibilitychange'));await settle();
 expect(fetcher).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Open Film 100'})).toBeTruthy();
});

it('ignores a cancelled slow request after the favourites change',async()=>{
 let finish!:(titles:LibraryTitle[])=>void;let oldSignal:AbortSignal|undefined;
 fetcher.mockImplementation(async(title,signal,kind)=>{
  if(kind==='upcoming')return [];
  if(title.id===1){oldSignal=signal;return new Promise(resolve=>{finish=resolve;});}
  return batch(200);
 });
 const view=render(<PickedForYouPreview {...props}/>);await settle();
 view.rerender(<PickedForYouPreview {...props} favourites={[t(2)]} library={[t(2)]}/>);await settle();
 expect(oldSignal?.aborted).toBe(true);expect(screen.getByRole('button',{name:'Open Film 200'})).toBeTruthy();
 await act(async()=>finish(batch(100)));
 expect(screen.queryByRole('button',{name:'Open Film 100'})).toBeNull();
});

it('manually replaces picks only after the new feed arrives and preserves the filter',async()=>{
 const reload=vi.fn().mockResolvedValue(undefined);
 let finish!:(titles:LibraryTitle[])=>void;
 let slow=false;
 fetcher.mockImplementation(async(_title,_signal,kind)=>{
  if(kind==='upcoming')return [];
  return slow?new Promise(resolve=>{finish=resolve;}):batch(100);
 });
 render(<PickedForYouPreview {...props} onRefresh={reload}/>);await settle();
 fireEvent.keyDown(screen.getByRole('combobox',{name:'Filter Recommendations'}),{key:'ArrowDown'});
 fireEvent.click(await screen.findByRole('option',{name:'Movies'}));
 const before=screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'));
 fetcher.mockClear();slow=true;
 const refresh=screen.getByRole('button',{name:'Refresh Recommendations'});
 await act(async()=>fireEvent.click(refresh));
 expect(reload).toHaveBeenCalledTimes(1);expect(fetcher).toHaveBeenCalledTimes(2);
 expect((refresh as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByRole('combobox',{name:'Filter Recommendations'}).textContent).toBe('Movies');
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
 await act(async()=>finish(batch(200)));
 expect((refresh as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(batch(200).slice(0,20).map(t=>'Open '+t.title));
});

const shown = () => screen.getAllByRole('button',{name:/^Open (Film|Show)/}).map(el=>el.getAttribute('aria-label'));
const selectFilter = async(label:string) => {
 fireEvent.keyDown(screen.getByRole('combobox',{name:'Filter Recommendations'}),{key:'ArrowDown'});
 fireEvent.click(await screen.findByRole('option',{name:label}));
};
const refresh = async()=>{await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Refresh Recommendations'})));};
const movies=Array.from({length:60},(_,i)=>t(100+i));
const shows=Array.from({length:60},(_,i)=>({...t(100+i),type:'tv' as const,title:`Show ${100+i}`}));
const mixedProps={...props,favourites:[t(1),{...t(2),type:'tv' as const}],library:[]};
function cachedFeed(){fetcher.mockImplementation(async(title,_signal,kind)=>kind==='upcoming'?[]:title.type==='tv'?shows:movies);}

it.each(['All','Movies','TV Shows'])('replaces all 20 %s picks even with cached TMDB data, then keeps them on Home return',async label=>{
 cachedFeed();let page=render(<PickedForYouPreview {...mixedProps}/>);await settle();
 if(label!=='All')await selectFilter(label);
 const before=shown();await refresh();const next=shown();
 expect(next).toHaveLength(20);expect(next.every(name=>!before.includes(name))).toBe(true);
 expect(screen.getByRole('combobox',{name:'Filter Recommendations'}).textContent).toBe(label);
 page.unmount();page=render(<PickedForYouPreview {...mixedProps}/>);await settle();
 if(label!=='All')await selectFilter(label);
 expect(shown()).toEqual(next);
});

it.each([['Movies','TV Shows'],['TV Shows','Movies']])('refreshes %s without changing or reordering the hidden %s picks',async(selected,hidden)=>{
 cachedFeed();render(<PickedForYouPreview {...mixedProps}/>);await settle();await selectFilter(hidden);
 const card=screen.getAllByRole('button',{name:/^Open (Film|Show)/})[0];
 fireEvent.keyDown(card,{key:' '});fireEvent.keyDown(card,{key:'ArrowRight'});fireEvent.keyDown(card,{key:'Enter'});
 const before=shown();await selectFilter(selected);await refresh();await selectFilter(hidden);
 expect(shown()).toEqual(before);
});

it('cycles through unused matches before returning to an earlier batch',async()=>{
 fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:movies);
 render(<PickedForYouPreview {...props}/>);await settle();const first=shown();
 await refresh();const second=shown();await refresh();const third=shown();
 expect(new Set([...first,...second,...third]).size).toBe(60);
 await refresh();expect(shown()).toEqual(first);
});

it('keeps the displayed picks on a failed refresh and lets a later tap retry',async()=>{
 let fail=false;
 fetcher.mockImplementation(async(_title,_signal,kind)=>{if(fail)throw Error('Offline');return kind==='upcoming'?[]:movies;});
 render(<PickedForYouPreview {...props}/>);await settle();const before=shown();fail=true;await refresh();
 expect(shown()).toEqual(before);expect((screen.getByRole('button',{name:'Refresh Recommendations'}) as HTMLButtonElement).disabled).toBe(false);
 fail=false;await refresh();expect(shown()).not.toEqual(before);
});

it('keeps a small exhausted pool intact and explains that no new matches are available',async()=>{
 const info=vi.spyOn(toast,'info');fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:movies.slice(0,5));
 render(<PickedForYouPreview {...props}/>);await settle();const before=shown();await refresh();
 expect(shown()).toEqual(before);expect(info).toHaveBeenCalledWith('No new picks right now. Your current choices are kept.');
});

it('does not bring back saved or dismissed titles when replacing picks',async()=>{
 fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:movies);
 render(<PickedForYouPreview {...props} library={[t(1),t(125)]}/>);await settle();
 fireEvent.click(screen.getByRole('button',{name:'Options for Film 100'}));
 fireEvent.click(within(screen.getByRole('dialog',{name:'Film 100'})).getByRole('button',{name:'Not interested'}));
 await refresh();await refresh();
 expect(screen.queryByRole('button',{name:'Open Film 100'})).toBeNull();expect(screen.queryByRole('button',{name:'Open Film 125'})).toBeNull();
 expect(JSON.parse(localStorage.getItem('cinegeek.preview.picked-dismissed.refresh-test')!)).toContain(titleKey(t(100)));
});
