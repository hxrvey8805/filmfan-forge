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
const actor=(id:number)=>({id,name:`Actor ${id}`,profilePath:''});
const pairCalls=()=>api.invoke.mock.calls.filter(([,args])=>args.body.action==='getRandomActors').length;
const view=(access=planFixture('free'))=><ProAccessContext.Provider value={access}><DailyPuzzle/></ProAccessContext.Provider>;
async function ready(access?:ProAccess){const result=render(view(access));await screen.findByRole('button',{name:/Start game/});return result;}
async function shuffle(){fireEvent.click(screen.getByRole('button',{name:/Shuffle pair/}));await waitFor(()=>expect(screen.queryByText('Finding actors…')).toBeNull());}
beforeEach(()=>{
 pairs=0;localStorage.clear();api.rpc.mockReset();api.invoke.mockReset();api.toast.mockReset();
 Object.defineProperty(Element.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
 api.rpc.mockImplementation(async name=>name==='start_cinegeek_game'?{data:{status:'playing',expires_at:new Date(Date.now()+120000).toISOString()},error:null}:{data:null,error:null});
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
it('starts a new Pro picker after leaving a played round and retains unlimited games',async()=>{
 const first=await ready(planFixture('monthly'));await shuffle();await shuffle();
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});first.unmount();
 await ready(planFixture('monthly'));expect(pairCalls()).toBe(4);expect(screen.getByRole('button',{name:'Shuffle pair · 2 left'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/Start game/}));await screen.findByRole('button',{name:'Shared Film'});
 const starts=api.rpc.mock.calls.filter(([name])=>name==='start_cinegeek_game');expect(starts).toHaveLength(2);expect(starts[0][1].p_game).not.toBe(starts[1][1].p_game);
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
