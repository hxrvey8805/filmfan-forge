// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PickedForYouPreview } from '../src/preview/PickedForYouPreview';
import { livePreviewRecommendations } from '../src/preview/live-recommendations';
import type { LibraryTitle } from '../src/lib/home-lists';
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

it('coalesces app/window returns and keeps current picks while refreshing',async()=>{
 let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 fetcher.mockImplementation(async(_title,_signal,kind)=>kind==='upcoming'?[]:batch(100));
 render(<PickedForYouPreview {...props}/>);await settle();fetcher.mockClear();
 now+=59_000;fireEvent.focus(window);await settle();expect(fetcher).not.toHaveBeenCalled();
 now+=2_000;fireEvent.focus(window);fireEvent(document,new Event('visibilitychange'));await settle();
 expect(fetcher).toHaveBeenCalledTimes(2);expect(screen.getByRole('button',{name:'Open Film 100'})).toBeTruthy();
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

it('manually refreshes immediately, rereads the library and preserves the filter and unsaved picks',async()=>{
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
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
});
