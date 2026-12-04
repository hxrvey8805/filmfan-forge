// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import Index from '../src/pages/Index';
import {AIPrivacyProvider} from '../src/components/AIPrivacy';
import {supabase as preview} from '../src/preview/client';
vi.mock('@/integrations/supabase/client',async()=>import('../src/preview/client'));
afterEach(async()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();await preview.auth.signOut();});
it.each([true,false])('uses the actual library for a %s guest flag, persists actions and rereads shelves on returning',async guest=>{
 vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect(){}});
 HTMLElement.prototype.scrollIntoView=()=>{};
 const user={id:guest?'guest-library':'registered-library',is_anonymous:guest};
 vi.spyOn(preview.auth,'getSession').mockResolvedValue({data:{session:{user} as never}});
 vi.spyOn(preview.auth,'getUser').mockResolvedValue({data:{user:user as never}});
 await preview.from('user_titles').delete().eq('user_id',user.id);
 const add=(id:number,list_type:string)=>preview.from('user_titles').insert({id:`row-${id}`,user_id:user.id,title_id:id,type:'movie',title:`Seed ${id}`,poster_path:'',list_type});
 await add(1,'favourite');await add(2,'watchlist');await add(3,'watched');
 const invoke=vi.spyOn(preview.functions,'invoke').mockImplementation(async(name,options)=>{
  if(name!=='title-recommendations')return {data:null,error:null};
  const q=options?.body;
  return {error:null,data:{source:'tmdb',seed:{id:q?.id,type:q?.type},titles:q?.kind==='upcoming'?[]:Array.from({length:25},(_,i)=>({id:100+i,type:'movie',title:`Pick ${100+i}`,posterPath:''}))}};
 });
 let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 render(<MemoryRouter><AIPrivacyProvider><Index/></AIPrivacyProvider></MemoryRouter>);
 await screen.findByRole('button',{name:'Open Pick 100'});
 // Refresh belongs only to recommendations; every library shelf keeps its +.
 for(const label of ['Watch list','Watching','Favourites','Watched']){
  fireEvent.mouseDown(screen.getByRole('tab',{name:label,exact:true}),{button:0});
  expect(within(screen.getByRole('region',{name:'Your library'})).queryByRole('button',{name:/^Refresh /})).toBeNull();
  expect(within(screen.getByRole('tabpanel')).getByRole('button',{name:/^Add to /})).toBeTruthy();
 }
 fireEvent.mouseDown(screen.getByRole('tab',{name:'Watch list',exact:true}),{button:0});
 expect(screen.getAllByRole('button',{name:/^Refresh /})).toHaveLength(1);
 expect(screen.getByRole('button',{name:'Refresh Recommendations'})).toBeTruthy();
 expect(invoke.mock.calls.filter(([name])=>name==='title-recommendations').map(([,opts])=>opts?.body?.id)).toEqual(expect.arrayContaining([1,2]));
 expect(invoke.mock.calls.some(([,opts])=>opts?.body?.id===3)).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'Options for Pick 100'}));
 await act(async()=>fireEvent.click(within(screen.getByRole('dialog',{name:'Pick 100'})).getByRole('button',{name:'Add to Watched'})));
 const rows=(await preview.from('user_titles').select().eq('user_id',user.id).eq('title_id',100)).data;
 expect(rows).toHaveLength(1);expect(rows[0].list_type).toBe('watched');
 expect(screen.queryByRole('button',{name:'Undo'})).toBeNull();
 expect(document.querySelector('.picked-feedback')).toBeNull();
 expect(within(screen.getByLabelText('Recommendations titles')).queryByRole('button',{name:'Open Pick 100'})).toBeNull();
 expect(localStorage.getItem(`cinegeek.picked.v1.${user.id}.shown.v1`)).toContain('Pick 101');
 expect(localStorage.getItem(`cinegeek.picked.v1.${guest?'registered-library':'guest-library'}.shown.v1`)).toBeNull();
 // Refreshing recommendations rereads the library without changing its filter.
 fireEvent.click(screen.getByRole('tab',{name:'Watch list'}));
 fireEvent.keyDown(screen.getByRole('combobox',{name:'Filter Watch List'}),{key:'ArrowDown'});
 fireEvent.click(await screen.findByRole('option',{name:'Movies'}));
 await add(5,'watchlist');
 invoke.mockClear();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Refresh Recommendations'})));
 expect(invoke.mock.calls.some(([name])=>name==='title-recommendations')).toBe(true);
 expect(screen.getByRole('button',{name:'Open Seed 5'})).toBeTruthy();
 expect(screen.getByRole('combobox',{name:'Filter Watch List'}).textContent).toBe('Movies');
 // Another device changes the saved library while Home is in the background.
 await add(4,'favourite');invoke.mockClear();now+=61_000;
 await act(async()=>fireEvent.focus(window));
 expect(invoke.mock.calls.some(([name,opts])=>name==='title-recommendations'&&opts?.body?.id===4)).toBe(true);
 expect(within(screen.getByLabelText('Recommendations titles')).queryByRole('button',{name:'Open Pick 100'})).toBeNull();
 expect((await preview.from('user_titles').select().eq('user_id',user.id).eq('title_id',100)).data).toHaveLength(1);
});
