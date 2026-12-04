// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Index from '../src/pages/Index';
import { toast } from 'sonner';
import { AIPrivacyProvider } from '../src/components/AIPrivacy';
import { supabase as preview } from '../src/preview/client';
import { completeOnboarding } from '../src/lib/onboarding-service';
import { homeListKey } from '../src/lib/home-list-storage';
import { posterOrderKey } from '../src/lib/poster-order';

vi.mock('@/integrations/supabase/client', async () => import('../src/preview/client'));
const title = {id:335984,title:'Blade Runner 2049',type:'movie' as const,posterPath:'',year:2017};
let owner: string;
const add = (list_type: string) => preview.from('user_titles').insert({user_id:owner,title_id:title.id,
  title:title.title,type:title.type,poster_path:'',year:2017,progress:37,list_type});
const records = async () => (await preview.from('user_titles').select().eq('user_id',owner).eq('title_id',title.id)).data;
const shelves = async () => (await records()).map(row => row.list_type).sort();
beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  owner = (await preview.auth.signInWithPassword()).data.user.id;
  await preview.from('user_titles').delete().eq('title_id',title.id);
  await add('watchlist');
});
afterEach(async () => {cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();localStorage.clear();await preview.auth.signOut();});
async function home() {
  render(<MemoryRouter><AIPrivacyProvider><Index/></AIPrivacyProvider></MemoryRouter>);
  await screen.findByRole('tablist',{name:'Library shelves'});
}
function tab(name:string) { fireEvent.mouseDown(screen.getByRole('tab',{name}),{button:0}); }
async function searchAdd(shelf:string,button:string) {
  tab(shelf); fireEvent.click(screen.getByRole('button',{name:button}));
  const modal = screen.getByRole('dialog');
  fireEvent.change(within(modal).getByRole('textbox'),{target:{value:'Blade Runner'}});
  const result = await within(modal).findByRole('button',{name:/Blade Runner 2049/});
  await act(async () => { fireEvent.click(result); });
}
async function choose(target:string) {
  fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button',{name:'Options for Blade Runner 2049'}));
  await act(async () => {fireEvent.click(within(screen.getByRole('dialog',{name:title.title})).getByRole('button',{name:target}));});
}

it.each([['Watching','Add to Currently Watching'],['Favourites','Add to Favourites'],['Watched','Add to Watched']])(
  'moves a Watchlist title to %s through + and names the previous list', async (shelf,button) => {
  const message=vi.spyOn(toast,'success');
  await home(); await searchAdd(shelf,button);
  expect(await shelves()).toEqual([shelf==='Favourites'?'favourite':shelf.toLowerCase()]);
  expect((await records())[0].progress).toBe(37);
  expect(message).toHaveBeenCalledWith(`Moved “Blade Runner 2049” from Watchlist to ${shelf}.`);
  expect(within(screen.getByRole('tabpanel')).getByRole('button',{name:'Open Blade Runner 2049'})).toBeTruthy();
  tab('Watch list'); expect(within(screen.getByRole('tabpanel')).queryByRole('button',{name:'Open Blade Runner 2049'})).toBeNull();
});
it('allows adding elsewhere after removing the original title', async () => {
  await home();
  fireEvent.click(screen.getByRole('button',{name:'Options for Blade Runner 2049'}));
  const menu=screen.getByRole('dialog',{name:title.title});
  fireEvent.click(within(menu).getByRole('button',{name:'Remove from list'}));
  await act(async()=>fireEvent.click(within(menu).getByRole('button',{name:'Remove title'})));
  expect(await shelves()).toEqual([]);
  await searchAdd('Watching','Add to Currently Watching');
  expect(await shelves()).toEqual(['watching']);
});
it.each(['watching','watched'])('still allows a Favourite alongside %s through the normal add button', async source => {
  await preview.from('user_titles').update({list_type:source}).eq('title_id',title.id);
  await home();await searchAdd('Favourites','Add to Favourites');
  expect(await shelves()).toEqual(['favourite',source]);
  const before=await records();
  await searchAdd('Favourites','Add to Favourites');
  expect(await records()).toEqual(before);
});
it('checks current server membership when Home has an older snapshot', async () => {
  await home();
  await preview.from('user_titles').update({list_type:'watching'}).eq('title_id',title.id);
  const message=vi.spyOn(toast,'success');
  await searchAdd('Watched','Add to Watched');
  expect(await shelves()).toEqual(['watched']);
  expect(message).toHaveBeenCalledWith('Moved “Blade Runner 2049” from Watching to Watched.');
});
it('three-dot actions keep Watching + Favourites, then Watched + Favourites; Watchlist replaces both', async () => {
  await home(); await choose('Watching'); tab('Watching');
  expect((await records())[0].progress).toBe(37);
  await choose('Favourites');
  expect(await shelves()).toEqual(['favourite','watching']);
  expect(within(screen.getByRole('tabpanel')).getByRole('button',{name:'Open Blade Runner 2049'})).toBeTruthy();
  await choose('Watched');
  expect(await shelves()).toEqual(['favourite','watched']);
  tab('Favourites'); await choose('Watch list');
  expect(await shelves()).toEqual(['watchlist']);
  expect(within(screen.getByRole('tabpanel')).queryByRole('button',{name:'Open Blade Runner 2049'})).toBeNull();
});
it('adding Watched through + replaces Watching and preserves Favourites and every My Lists copy', async () => {
  await preview.from('user_titles').delete().eq('title_id',title.id);
  await add('watching'); await add('favourite');
  const lists = [{id:'mine',name:'My picks',mode:'manual',titles:[title]},
    {id:'another',name:'Another list',mode:'manual',titles:[title]}];
  localStorage.setItem(homeListKey(owner),JSON.stringify(lists));
  await home(); await searchAdd('Watched','Add to Watched');
  expect(await shelves()).toEqual(['favourite','watched']);
  expect(JSON.parse(localStorage.getItem(homeListKey(owner))!)).toEqual(lists);
  tab('Watching'); expect(within(screen.getByRole('tabpanel')).queryByRole('button',{name:'Open Blade Runner 2049'})).toBeNull();
});
it('adding from a custom list follows the shelf rules without affecting any other custom list', async () => {
  localStorage.setItem(homeListKey(owner),JSON.stringify([
    {id:'mine',name:'My picks',mode:'manual',titles:[title]},
    {id:'another',name:'Another list',mode:'manual',titles:[title]},
  ]));
  await home();fireEvent.click(screen.getByRole('button',{name:'My picks'}));
  fireEvent.click(within(document.getElementById('my-lists')!).getByRole('button',{name:'Options for Blade Runner 2049'}));
  await act(async () => fireEvent.click(within(screen.getByRole('dialog',{name:title.title})).getByRole('button',{name:'Watching'})));
  expect(await shelves()).toEqual(['watching']);
  const saved=JSON.parse(localStorage.getItem(homeListKey(owner))!);
  expect(saved[0].titles).toEqual([]); expect(saved[1].titles).toEqual([title]);
});
it('onboarding cannot silently move an existing title, but succeeds after removal and remains retry-safe', async () => {
  const before=await records();
  await expect(completeOnboarding(owner,[title])).rejects.toMatchObject({code:'23505'});
  expect(await records()).toEqual(before);
  await preview.from('user_titles').delete().eq('title_id',title.id);
  await add('favourite');
  await completeOnboarding(owner,[title]); await completeOnboarding(owner,[title]);
  await waitFor(async () => expect(await shelves()).toEqual(['favourite','watching']));
});

it.each(['Blade Runner 2049','Eraserhead','Peaky Blinders'])('top search opens %s in Focus room without adding or moving any title', async name => {
  await preview.from('user_titles').delete().eq('title_id',title.id);
  await add('watched'); await add('favourite');
  const before = (await preview.from('user_titles').select().eq('user_id',owner)).data;
  await home();
  const selectedTab = screen.getByRole('tab',{selected:true}).textContent;
  fireEvent.click(screen.getByRole('button',{name:'Find a title for Focus'}));
  const search = screen.getByRole('dialog',{name:'Focus room'});
  fireEvent.change(within(search).getByRole('textbox'),{target:{value:name}});
  const result = await within(search).findByRole('button',{name:new RegExp(name)});
  await act(async () => fireEvent.click(result));
  const setup = screen.getByRole('dialog',{name});
  expect(within(setup).getByRole('button',{name:'Enter room'})).toBeTruthy();
  expect(within(setup).queryByLabelText('Your position')).toBeNull();
  expect((await preview.from('user_titles').select().eq('user_id',owner)).data).toEqual(before);
  expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(selectedTab);
});

it('names every removed source when + moves Watching and Favourites back to Watchlist', async()=>{
 await preview.from('user_titles').delete().eq('title_id',title.id);await add('watching');await add('favourite');
 const message=vi.spyOn(toast,'success');await home();await searchAdd('Watch list','Add to Watch List');
 expect(await shelves()).toEqual(['watchlist']);
 expect(message).toHaveBeenCalledWith('Moved “Blade Runner 2049” from Watching and Favourites to Watchlist.');
 expect((await records())[0].progress).toBe(37);
});
it('does not duplicate or move a title already in the selected list',async()=>{
 const before=await records();const message=vi.spyOn(toast,'info');const rpc=vi.spyOn(preview,'rpc');
 await home();await searchAdd('Watch list','Add to Watch List');
 expect(await records()).toEqual(before);expect(message).toHaveBeenCalledWith('“Blade Runner 2049” is already in Watchlist.');
 expect(rpc.mock.calls.some(([name])=>name==='move_cinegeek_library_title')).toBe(false);
});
it('retains the original title and progress when the atomic move fails',async()=>{
 const before=await records();const original=preview.rpc;const success=vi.spyOn(toast,'success');const error=vi.spyOn(toast,'error');
 vi.spyOn(preview,'rpc').mockImplementation(async(name,args)=>name==='move_cinegeek_library_title'?{data:null,error:{message:'Offline'}}:original(name,args));
 await home();await searchAdd('Watched','Add to Watched');
 expect(await records()).toEqual(before);expect(success).not.toHaveBeenCalled();expect(error).toHaveBeenCalled();
});

const visibleTitles = () => Array.from(screen.getByRole('tabpanel').querySelectorAll('[data-reorder-key]')).map(node=>node.getAttribute('data-reorder-key'));
it.each([
 ['Watch list','Add to Watch List','watchlist'],['Watching','Add to Currently Watching','watching'],
 ['Favourites','Add to Favourites','favourite'],['Watched','Add to Watched','watched'],
])('places new + additions first in %s and keeps that order after reopening',async(label,button,shelf)=>{
 await preview.from('user_titles').delete().eq('title_id',title.id);
 for (const id of [801,802]) await preview.from('user_titles').insert({user_id:owner,title_id:id,type:'movie',title:'Existing '+id,list_type:shelf});
 const key=posterOrderKey(owner,'shelf:'+shelf);
 localStorage.setItem(key,JSON.stringify(['movie:802','movie:335984','movie:801']));
 await home();tab(label);const before=visibleTitles();await searchAdd(label,button);
 expect(visibleTitles()).toEqual(['movie:335984',...before]);
 cleanup();await home();tab(label);expect(visibleTitles()).toEqual(['movie:335984',...before]);
});
it.each(['plus','menu'])('moves a title to the front using %s without changing compatible Favourites order',async(method)=>{
 await preview.from('user_titles').delete().eq('title_id',title.id);await add('watching');await add('favourite');
 for(const id of [801,802]) await preview.from('user_titles').insert({user_id:owner,title_id:id,type:'movie',title:'Existing '+id,list_type:'watched'});
 localStorage.setItem(posterOrderKey(owner,'shelf:watched'),JSON.stringify(['movie:802','movie:335984','movie:801']));
 const favouriteKey=posterOrderKey(owner,'shelf:favourite'),favouriteOrder=JSON.stringify(['movie:801','movie:335984']);
 localStorage.setItem(favouriteKey,favouriteOrder);
 await home();tab('Watched');const before=visibleTitles();
 if(method==='plus')await searchAdd('Watched','Add to Watched');else{tab('Watching');await choose('Watched');tab('Watched');}
 expect(visibleTitles()).toEqual(['movie:335984',...before]);
 expect(localStorage.getItem(favouriteKey)).toBe(favouriteOrder);
 expect(await shelves()).toEqual(['favourite','watched']);
});
