// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PickedForYou } from '../src/components/PickedForYou';
import { toast } from 'sonner';
const t=(id:number)=>({id,type:'movie' as const,title:`Film ${id}`,posterPath:'',year:2020});
const feeds=[{title:t(1),source:'favourite' as const,titles:Array.from({length:24},(_,i)=>t(i+10))}];
const key='cinegeek.preview.test-picks';
const open=vi.fn(),undoSave=vi.fn(),save=vi.fn();
const view=(library:ReturnType<typeof t>[]=[])=><PickedForYou feeds={feeds} library={library} storageKey={key} onSave={save} onOpen={open}/>;
beforeEach(()=>{
 vi.clearAllMocks();save.mockResolvedValue(undoSave);undoSave.mockResolvedValue(undefined);
 vi.stubGlobal('PointerEvent',MouseEvent);
 HTMLElement.prototype.hasPointerCapture=()=>false;
 HTMLElement.prototype.setPointerCapture=()=>{};
 HTMLElement.prototype.releasePointerCapture=()=>{};
 HTMLElement.prototype.scrollIntoView=()=>{};
});
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals();vi.restoreAllMocks();vi.useRealTimers();});
async function menu(id:number){
 fireEvent.click(screen.getByRole('button',{name:`Options for Film ${id}`}));
 return screen.findByRole('dialog',{name:`Film ${id}`});
}
it('shows up to twenty directly in the row and opens the last title without a See all screen',()=>{
 render(view());
 const row=screen.getByLabelText('Recommendations titles');
 expect(within(row).getAllByRole('button',{name:/^Open Film/})).toHaveLength(20);
 expect(screen.queryByRole('button',{name:'See all'})).toBeNull();
 fireEvent.click(within(row).getByRole('button',{name:'Open Film 29'}));
 expect(open).toHaveBeenCalledWith(t(29));expect(screen.queryByRole('dialog')).toBeNull();
});
it('replaces a dismissed title, remembers it on remount and Undo restores it',async()=>{
 const rendered=render(view());
 fireEvent.click(within(await menu(10)).getByRole('button',{name:'Not interested'}));
 expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();
 expect(screen.getByRole('button',{name:'Open Film 30'})).toBeTruthy();
 expect(screen.getAllByRole('button',{name:/^Open Film/})).toHaveLength(20);
 expect(JSON.parse(localStorage.getItem(key)!)).toEqual(['movie:10']);
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(screen.getByRole('button',{name:'Open Film 10'})).toBeTruthy();
 fireEvent.click(within(await menu(10)).getByRole('button',{name:'Not interested'}));
 rendered.unmount();render(view());expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();
});
it('saves and replaces only after success, and Undo invokes the exact save reversal',async()=>{
 render(view());fireEvent.click(within(await menu(10)).getByRole('button',{name:'Add to Watchlist'}));
 await act(async()=>{});expect(save).toHaveBeenCalledWith(t(10),'watchlist');
 expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(undoSave).toHaveBeenCalledTimes(1);expect(screen.getByRole('button',{name:'Open Film 10'})).toBeTruthy();
});
it('does not remove a suggestion after a failed save or offer a false Undo',async()=>{
 save.mockRejectedValueOnce(Error('Offline'));const error=vi.spyOn(toast,'error');render(view());
 fireEvent.click(within(await menu(10)).getByRole('button',{name:'Add to Watchlist'}));await act(async()=>{});
 expect(screen.getByRole('button',{name:'Open Film 10'})).toBeTruthy();expect(screen.queryByRole('button',{name:'Undo'})).toBeNull();expect(error).toHaveBeenCalled();
});
it('keeps a failed Undo available and prevents repeated saves during an outstanding request',async()=>{
 let finish!:(value:typeof undoSave)=>void;save.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 render(view());fireEvent.click(within(await menu(10)).getByRole('button',{name:'Add to Watchlist'}));
 expect((screen.getByRole('button',{name:'Options for Film 11'}) as HTMLButtonElement).disabled).toBe(true);
 await act(async()=>finish(undoSave));undoSave.mockRejectedValueOnce(Error('Offline'));vi.spyOn(toast,'error');
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();expect(screen.getByRole('button',{name:'Undo'})).toBeTruthy();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(screen.getByRole('button',{name:'Open Film 10'})).toBeTruthy();
});
it('excludes saved titles and clears its brief confirmation after ten seconds',async()=>{
 render(view([t(10)]));expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();
 const m=await menu(11);vi.useFakeTimers();fireEvent.click(within(m).getByRole('button',{name:'Not interested'}));
 expect(screen.getByRole('button',{name:'Undo'})).toBeTruthy();
 act(()=>vi.advanceTimersByTime(10000));expect(screen.queryByRole('button',{name:'Undo'})).toBeNull();
});

it('saves the twentieth title to Watched through the shared panel, backfills and supports Undo',async()=>{
 render(view());
 const m=await menu(29);
 expect(m.classList.contains('move-title-panel')).toBe(true);
 expect(within(m).getByRole('button',{name:'Add to Watchlist'})).toBeTruthy();
 fireEvent.click(within(m).getByRole('button',{name:'Add to Watched'}));await act(async()=>{});
 expect(save).toHaveBeenCalledWith(t(29),'watched');
 expect(screen.queryByRole('button',{name:'Open Film 29'})).toBeNull();
 expect(screen.getByRole('button',{name:'Open Film 30'})).toBeTruthy();
 expect(screen.getAllByRole('status').some(node=>node.textContent?.includes('to Watched'))).toBe(true);
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(undoSave).toHaveBeenCalledTimes(1);
 expect(screen.getByRole('button',{name:'Open Film 29'})).toBeTruthy();
});

it('uses the library filter and saves a filtered reorder without moving hidden TV positions',async()=>{
 const tv={...t(2),type:'tv' as const,title:'TV 2'};
 const mixed=[{...feeds[0],titles:[t(10),tv,t(11),t(12)]}];
 const component=()=> <PickedForYou feeds={mixed} library={[]} storageKey={key} onSave={save} onOpen={open}/>;
 const order=()=>Array.from(document.querySelectorAll<HTMLElement>('[data-reorder-key]')).map(node=>node.dataset.reorderKey);
 const first=render(component());
 fireEvent.keyDown(screen.getByRole('combobox',{name:'Filter Recommendations'}),{key:'ArrowDown'});
 fireEvent.click(await screen.findByRole('option',{name:'Movies'}));
 expect(order()).toEqual(['movie:10','movie:11','movie:12']);
 const card=screen.getByRole('button',{name:'Open Film 10'});
 fireEvent.keyDown(card,{key:' '});fireEvent.keyDown(card,{key:'ArrowRight'});fireEvent.keyDown(card,{key:'Enter'});
 expect(order()).toEqual(['movie:11','movie:10','movie:12']);
 first.unmount();render(component());
 expect(order()).toEqual(['movie:11','tv:2','movie:10','movie:12']);expect(open).not.toHaveBeenCalled();
});

it('shows loading and actionable retry instead of invented recommendations',()=>{
 const retry=vi.fn();
 const {rerender}=render(<PickedForYou feeds={[]} library={[]} storageKey={key} onSave={save} onOpen={open} loading/>);
 expect(screen.getByText('Finding your next watch…')).toBeTruthy();expect(screen.queryByRole('button',{name:/^Open /})).toBeNull();
 rerender(<PickedForYou feeds={[]} library={[]} storageKey={key} onSave={save} onOpen={open} error onRetry={retry}/>);
 fireEvent.click(screen.getByRole('button',{name:'Try again'}));expect(retry).toHaveBeenCalledTimes(1);
});

it('makes a saved pick eligible again when removed from the library, without reloading',async()=>{
 const rendered=render(view());
 fireEvent.click(within(await menu(10)).getByRole('button',{name:'Add to Watched'}));await act(async()=>{});
 rendered.rerender(view([t(10)]));
 expect(screen.queryByRole('button',{name:'Open Film 10'})).toBeNull();
 rendered.rerender(view());
 expect(screen.getByRole('button',{name:'Open Film 10'})).toBeTruthy();
 expect(screen.getAllByRole('button',{name:/^Open Film/})).toHaveLength(20);
});

it('keeps unsaved picks and their order across Home remount and a changed feed, then fills a gap with fresh matches',async()=>{
 const rendered=render(view());
 const before=screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'));
 rendered.unmount();
 const fresh=[{...feeds[0],titles:Array.from({length:24},(_,i)=>t(i+100))}];
 const next=render(<PickedForYou feeds={[]} library={[]} storageKey={key} onSave={save} onOpen={open} loading/>);
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
 expect(screen.queryByText('Finding your next watch…')).toBeNull();
 next.rerender(<PickedForYou feeds={fresh} library={[]} storageKey={key} onSave={save} onOpen={open}/>);
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
 fireEvent.click(within(await menu(10)).getByRole('button',{name:'Not interested'}));
 expect(screen.getByRole('button',{name:'Open Film 100'})).toBeTruthy();
 expect(screen.getAllByRole('button',{name:/^Open Film/})).toHaveLength(20);
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Undo'})));
 expect(screen.getAllByRole('button',{name:/^Open Film/}).map(el=>el.getAttribute('aria-label'))).toEqual(before);
});

it('preserves picks when the refresh fails and keeps movie/TV identities separate',()=>{
 const future={...t(2),type:'tv' as const,title:'TV 2',releaseDate:'2099-01-01'};
 const mixed=[{...feeds[0],titles:[t(2),future,...feeds[0].titles]}];
 const {rerender}=render(<PickedForYou feeds={mixed} library={[]} storageKey={key} onSave={save} onOpen={open}/>);
 expect(screen.getByText('Coming soon · Series')).toBeTruthy();
 rerender(<PickedForYou feeds={[]} library={[t(2)]} storageKey={key} onSave={save} onOpen={open} error/>);
 expect(screen.getByRole('button',{name:'Open TV 2'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Open Film 2'})).toBeNull();
});
