// @vitest-environment jsdom
import {StrictMode} from 'react';
import {render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react';
import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import DailyPuzzle from '../src/pages/DailyPuzzle';
import {ProAccessContext} from '../src/hooks/use-pro-access';
import {planFixture} from './pro-access-fixture';
import {readActorRound,saveActorRound,actorRoundDay} from '../src/lib/actor-connect-round';
import type {ProAccess} from '../src/lib/pro-access';
const api=vi.hoisted(()=>({rpc:vi.fn(),invoke:vi.fn(),toast:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{rpc:api.rpc,functions:{invoke:api.invoke}}}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:api.toast})}));
let pairs=0;
const games=new Map<string,{status:string;expires_at:string}>();
const actor=(id:number)=>({id,name:`Actor ${id}`,profilePath:''});
const pairCalls=()=>api.invoke.mock.calls.filter(([,args])=>args.body.action==='getRandomActors').length;
const view=(access=planFixture('free'))=><ProAccessContext.Provider value={access}><DailyPuzzle/></ProAccessContext.Provider>;
async function ready(access?:ProAccess){const result=render(view(access));await screen.findByRole('button',{name:/Start game/});return result;}
async function shuffle(){fireEvent.click(screen.getByRole('button',{name:/Shuffle pair/}));await waitFor(()=>expect(screen.queryByText('Finding actors…')).toBeNull());}
beforeEach(()=>{
 pairs=0;games.clear();localStorage.clear();api.rpc.mockReset();api.invoke.mockReset();api.toast.mockReset();
 Object.defineProperty(Element.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
 api.rpc.mockImplementation(async(name,args)=>{
  if(name==='start_cinegeek_game'){
   if(!games.has(args.p_game))games.set(args.p_game,{status:'playing',expires_at:new Date(Date.now()+120000).toISOString()});
   return {data:games.get(args.p_game),error:null};
  }
  if(name==='end_cinegeek_game'&&games.has(args.p_game))games.get(args.p_game)!.status='lost';
  return {data:null,error:null};
 });
 api.invoke.mockImplementation(async(_name,{body})=>body.action==='getRandomActors'
  ?{data:{actors:[actor(++pairs*10),actor(pairs*10+1)]},error:null}
  :{data:{credits:[{id:1,type:'movie',title:'Shared Film',posterPath:''}]},error:null});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});

it.each([1,2,3])('reopening an unplayed Free choice %i preserves actors and remaining choices',async count=>{
 const first=await ready();for(let i=1;i<count;i++)await shuffle();
 const saved=readActorRound('viewer-a');first.unmount();await ready();
 expect(pairCalls()).toBe(count);expect(screen.getByText(saved!.actors[0].name)).toBeTruthy();
 const button=screen.getByRole('button',{name:`Shuffle pair · ${3-count} left`}) as HTMLButtonElement;
 expect(button.disabled).toBe(count===3);expect(readActorRound('viewer-a')).toEqual(saved);
});
it.each([1,2,3])('playing choice %i consumes the Free game across a reload even before access refreshes',async count=>{
 const first=await ready();for(let i=1;i<count;i++)await shuffle();
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
 expect(readActorRound('viewer-a')).toMatchObject({choicesUsed:count,spent:true});
 first.unmount();render(view());await screen.findByText('Today’s game is played');
 expect(pairCalls()).toBe(count);expect(screen.queryByRole('button',{name:/Start game|Shuffle pair/})).toBeNull();
});
it('honours the server’s used Free game with no saved state and fetches no new pair',async()=>{
 render(view({...planFixture('free'),gamesRemaining:0}));await screen.findByText('Today’s game is played');expect(pairCalls()).toBe(0);
});
it.each(['monthly','annual'] as const)('keeps every started %s pair and shuffle count across repeated reloads',async plan=>{
 for(const count of [1,2,3]){
  cleanup();localStorage.clear();games.clear();pairs=0;api.rpc.mockClear();api.invoke.mockClear();
  let first=await ready(planFixture(plan));for(let i=1;i<count;i++)await shuffle();
  fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
  const saved=readActorRound('viewer-a');const deadline=games.get(saved!.gameId!)!.expires_at;
  for(let reload=0;reload<2;reload++){
   first.unmount();first=render(view(planFixture(plan)));
   const resume=await screen.findByRole('button',{name:/Resume game/});await waitFor(()=>expect((resume as HTMLButtonElement).disabled).toBe(false));
   expect(pairCalls()).toBe(count);expect(screen.getByText(saved!.actors[0].name)).toBeTruthy();
   expect(screen.getByText(saved!.actors[1].name)).toBeTruthy();
   expect((screen.getByRole('button',{name:`Shuffle pair · ${3-count} left`}) as HTMLButtonElement).disabled).toBe(true);
   expect(readActorRound('viewer-a')).toMatchObject({choicesUsed:count,spent:true,gameId:saved!.gameId});
   fireEvent.click(resume);await screen.findByRole('button',{name:'Shared Film'});
   expect(games.size).toBe(1);expect(games.get(saved!.gameId!)!.expires_at).toBe(deadline);
  }
 }
});
it('resuming uses only the original remaining time instead of a new two-minute timer',async()=>{
 const first=await ready(planFixture('annual'));fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
 const before=Date.now();first.unmount();vi.spyOn(Date,'now').mockReturnValue(before+45000);
 render(view(planFixture('annual')));await screen.findByText(/Round in progress · 1:15 left/);
 fireEvent.click(screen.getByRole('button',{name:/Resume game/}));await screen.findByText('1:15');expect(games.size).toBe(1);
});
it('an offline resume keeps the used pair and choices instead of fetching another pair',async()=>{
 const first=await ready(planFixture('annual'));await shuffle();await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 api.rpc.mockResolvedValueOnce({data:null,error:{message:'offline'}});render(view(planFixture('annual')));
 await screen.findByText('Couldn’t resume your round. Try again.');expect(pairCalls()).toBe(3);expect(screen.getByText('Actor 30')).toBeTruthy();
 expect(screen.getByRole('button',{name:'Shuffle pair · 0 left'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/Resume game/}));await screen.findByRole('button',{name:'Shared Film'});expect(games.size).toBe(1);
});
it.each(['monthly','annual'] as const)('a %s round that timed out while closed unlocks a fresh set',async plan=>{
 const first=await ready(planFixture(plan));await shuffle();await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 vi.spyOn(Date,'now').mockReturnValue(Date.now()+121000);await ready(planFixture(plan));
 expect(pairCalls()).toBe(4);expect(screen.getByRole('button',{name:'Shuffle pair · 2 left'})).toBeTruthy();expect(readActorRound('viewer-a')?.spent).toBe(false);
});
it('a confirmed win unlocks fresh choices on reopening',async()=>{
 const first=await ready(planFixture('annual'));await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 games.get(readActorRound('viewer-a')!.gameId!)!.status='won';await ready(planFixture('annual'));expect(pairCalls()).toBe(3);expect(screen.getByRole('button',{name:'Shuffle pair · 2 left'})).toBeTruthy();
});
it('crossing UTC midnight does not refresh an active Pro pair',async()=>{
 vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-04T23:59:30Z'));
 const first=await ready(planFixture('annual'));await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});const saved=readActorRound('viewer-a');first.unmount();
 vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-05T00:00:15Z'));render(view(planFixture('annual')));
 await screen.findByText(/Round in progress · 1:15 left/);expect(pairCalls()).toBe(2);expect(screen.getByRole('button',{name:'Shuffle pair · 1 left'})).toBeTruthy();
 expect(readActorRound('viewer-a',localStorage,Date.now(),true)?.gameId).toBe(saved!.gameId);
});
it('a lost round cannot replenish choices before its original timeout',async()=>{
 const first=await ready(planFixture('annual'));await shuffle();await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 games.get(readActorRound('viewer-a')!.gameId!)!.status='lost';render(view(planFixture('annual')));
 await screen.findByText('This round has ended. Fresh choices unlock when its timer finishes.');expect(pairCalls()).toBe(3);
 expect((screen.getByRole('button',{name:/Resume game/}) as HTMLButtonElement).disabled).toBe(true);
 vi.spyOn(Date,'now').mockReturnValue(Date.now()+121000);await screen.findByRole('button',{name:/Start game/});expect(pairCalls()).toBe(4);
});
it('restores the selected film and cast screen without adding duplicate path steps',async()=>{
 api.invoke.mockImplementation(async(_name,{body})=>{
  if(body.action==='getRandomActors')return {data:{actors:[actor(++pairs*10),actor(pairs*10+1)]},error:null};
  if(body.action==='getActorFilmography')return {data:{credits:[{id:1,type:'movie',title:'Shared Film',posterPath:''}]},error:null};
  return {data:{cast:[{...actor(50),order:0,character:'Character',episodeCount:0}],castVersion:2},error:null};
 });
 const first=await ready(planFixture('annual'));fireEvent.click(screen.getByRole('button',{name:/Start game/}));
 fireEvent.click(await screen.findByRole('button',{name:'Shared Film'}));await screen.findByRole('button',{name:/Actor 50/});
 expect(readActorRound('viewer-a')?.progress?.path.map(x=>x.id)).toEqual([10,1]);first.unmount();
 render(view(planFixture('annual')));const resume=await screen.findByRole('button',{name:/Resume game/});await waitFor(()=>expect((resume as HTMLButtonElement).disabled).toBe(false));fireEvent.click(resume);
 await screen.findByRole('button',{name:/Actor 50/});expect(readActorRound('viewer-a')?.progress?.path.map(x=>x.id)).toEqual([10,1]);
 fireEvent.click(screen.getByRole('button',{name:/Actor 50/}));await screen.findByRole('button',{name:'Shared Film'});
 expect(readActorRound('viewer-a')?.progress?.path.map(x=>x.id)).toEqual([10,1,50]);expect(games.size).toBe(1);
});
it('keeps a result awaiting verification and submits the same saved proof after reopening',async()=>{
 const id='00000000-0000-4000-8000-000000000001';const deadline=new Date(Date.now()+60000).toISOString();
 const path=[{type:'actor' as const,id:10,name:'Actor 10',image:''},{type:'movie' as const,id:1,name:'Shared Film',image:''},{type:'actor' as const,id:11,name:'Actor 11',image:''}];
 saveActorRound('viewer-a',{day:actorRoundDay(),choicesUsed:3,actors:[actor(10),actor(11)],gameId:id,spent:true,progress:{path,expiresAt:deadline,view:'cast',phase:'checking'}});
 games.set(id,{status:'verifying',expires_at:deadline});
 api.invoke.mockResolvedValue({data:{won:true,xp:0},error:null});render(view(planFixture('annual')));
 await screen.findByText('Your connection is saved. Continue checking the result.');expect(pairCalls()).toBe(0);
 fireEvent.click(screen.getByRole('button',{name:'Retry verification'}));await screen.findByText('Connection complete!');
 expect(api.invoke).toHaveBeenCalledWith('game-result',{body:{gameId:id,path:path.map(({type,id})=>({type,id}))}});
});
it('Strict Mode restores an active Pro round without creating another pair or game',async()=>{
 const first=await ready(planFixture('annual'));await shuffle();await shuffle();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 render(<StrictMode>{view(planFixture('annual'))}</StrictMode>);const resume=await screen.findByRole('button',{name:/Resume game/});await waitFor(()=>expect((resume as HTMLButtonElement).disabled).toBe(false));
 expect(pairCalls()).toBe(3);expect(games.size).toBe(1);expect(screen.getByRole('button',{name:'Shuffle pair · 0 left'})).toBeTruthy();
});
it('failed shuffles keep the current pair and do not consume a choice',async()=>{
 await ready();api.invoke.mockResolvedValueOnce({data:null,error:{message:'offline'}});await shuffle();
 expect(readActorRound('viewer-a')?.choicesUsed).toBe(1);expect(screen.getByText('Actor 10')).toBeTruthy();expect(screen.getByRole('button',{name:'Shuffle pair · 2 left'})).toBeTruthy();
});
it('switching accounts cannot inherit the previous guest’s spent round or actors',async()=>{
 const first=await ready();fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
 first.rerender(view(planFixture('free','viewer-b')));await screen.findByRole('button',{name:/Start game/});
 expect(screen.getByText('Actor 20')).toBeTruthy();expect(readActorRound('viewer-a')?.spent).toBe(true);expect(readActorRound('viewer-b')?.spent).toBe(false);
});
it('an interrupted start retries the same ID after reopening instead of consuming twice',async()=>{
 const first=await ready();api.rpc.mockResolvedValueOnce({data:null,error:{message:'offline'}});
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await waitFor(()=>expect(api.toast).toHaveBeenCalled());
 const id=readActorRound('viewer-a')?.gameId;first.unmount();await ready();fireEvent.click(screen.getByRole('button',{name:/Start game/}));
 await screen.findByRole('button',{name:'Shared Film'});expect(api.rpc.mock.calls.filter(([name])=>name==='start_cinegeek_game').map(([,args])=>args.p_game)).toEqual([id,id]);expect(pairCalls()).toBe(1);
});
it('a delayed duplicate tap starts only one round',async()=>{
 await ready();let resolve!:(value:unknown)=>void;api.rpc.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 const button=screen.getByRole('button',{name:/Start game/});fireEvent.click(button);fireEvent.click(button);
 expect(api.rpc).toHaveBeenCalledTimes(1);resolve({data:{status:'playing',expires_at:new Date(Date.now()+120000).toISOString()},error:null});await screen.findByRole('button',{name:'Shared Film'});
});
it('a fresh UTC day restores the allowance and starts at the first choice',async()=>{
 saveActorRound('viewer-a',{day:'2020-01-01',choicesUsed:3,actors:[actor(1),actor(2)],gameId:'00000000-0000-4000-8000-000000000001',spent:true});
 await ready();expect(readActorRound('viewer-a')).toMatchObject({day:actorRoundDay(),choicesUsed:1,spent:false});
});
it('Strict Mode effect replay leaves one usable first choice',async()=>{
 render(<StrictMode>{view()}</StrictMode>);await screen.findByRole('button',{name:/Start game/});expect(readActorRound('viewer-a')?.choicesUsed).toBe(1);expect((screen.getByRole('button',{name:/Shuffle pair/}) as HTMLButtonElement).disabled).toBe(false);
});
it('a quota rejection caused by playing on another device shows the limit screen without a start-error toast',async()=>{
 await ready();api.rpc.mockResolvedValueOnce({data:null,error:{message:'Your free game is used for today'}});
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByText('Today’s game is played');expect(api.toast).not.toHaveBeenCalled();
});
it.each(['free','monthly'] as const)('an expired %s round advances to the correct screen',async plan=>{
 await ready(planFixture(plan));fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
 vi.spyOn(Date,'now').mockReturnValue(Date.now()+121000);
 if(plan==='free'){await screen.findByText('Today’s game is played');expect(pairCalls()).toBe(1);}
 else{await screen.findByRole('button',{name:/Start game/});expect(pairCalls()).toBe(2);expect(readActorRound('viewer-a')).toMatchObject({spent:false,choicesUsed:1});}
});
it('a retry whose server round already ended opens the next Pro picker without getting stuck',async()=>{
 await ready(planFixture('annual'));api.rpc.mockResolvedValueOnce({data:{status:'lost',expires_at:new Date(Date.now()-1000).toISOString()},error:null});
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByText('Actor 20');
 expect((screen.getByRole('button',{name:/Start game/}) as HTMLButtonElement).disabled).toBe(false);expect(readActorRound('viewer-a')?.spent).toBe(false);
});
