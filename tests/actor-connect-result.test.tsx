// @vitest-environment jsdom
import {act,render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react';
import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import DailyPuzzle from '../src/pages/DailyPuzzle';
import {ProAccessContext} from '../src/hooks/use-pro-access';
import {planFixture} from './pro-access-fixture';
const api=vi.hoisted(()=>({rpc:vi.fn(),invoke:vi.fn(),result:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{rpc:api.rpc,functions:{invoke:api.invoke}}}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn()})}));
const actor=(id:number,name:string)=>({id,name,profilePath:'',order:id,character:'',episodeCount:0});
const cast=[actor(1,'Start Actor'),actor(2,'Bridge Actor'),actor(3,'Target Actor')];
beforeEach(()=>{
 Object.defineProperty(Element.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
 api.rpc.mockReset();api.invoke.mockReset();api.result.mockReset();
 api.rpc.mockImplementation(async(name)=>name==='start_cinegeek_game'?{data:{status:'playing',expires_at:new Date(Date.now()+120000).toISOString()},error:null}:{data:null,error:null});
 api.invoke.mockImplementation(async(name,{body})=>{
  if(name==='game-result')return api.result(body);
  if(body.action==='getRandomActors')return {data:{actors:[cast[0],cast[2]]},error:null};
  if(body.action==='getActorFilmography')return {data:{credits:[{id:10,type:'movie',title:'Shared Film',posterPath:'',character:'Character'}]},error:null};
  return {data:{cast,castVersion:2},error:null};
 });
});
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});
async function connect(){
 render(<ProAccessContext.Provider value={planFixture('monthly')}><DailyPuzzle/></ProAccessContext.Provider>);
 const start=await screen.findByRole('button',{name:/Start game/});await waitFor(()=>expect((start as HTMLButtonElement).disabled).toBe(false));fireEvent.click(start);
 fireEvent.click(await screen.findByRole('button',{name:'Shared Film'}));fireEvent.click(await screen.findByRole('button',{name:'Bridge Actor'}));
 fireEvent.click(await screen.findByRole('button',{name:'Shared Film'}));fireEvent.click(await screen.findByRole('button',{name:/Target Actor Target/}));
}
it('a genuine repeated-film route submits intact and opens the reward only after server acceptance',async()=>{
 api.result.mockResolvedValue({data:{won:true,xp:75},error:null});await connect();
 await screen.findByText('Connection complete!');expect(api.result.mock.calls[0][0].path.map((s:{id:number})=>s.id)).toEqual([1,10,2,10,3]);
 expect(screen.getByRole('dialog')).toBeTruthy();expect(api.result).toHaveBeenCalledTimes(1);
});
it('a rejected result is final, without an endless retry or reward',async()=>{
 api.result.mockResolvedValue({data:{won:false,xp:0},error:null});await connect();
 await screen.findByText('Connection not confirmed');expect(screen.queryByRole('button',{name:'Retry verification'})).toBeNull();expect(screen.queryByRole('dialog')).toBeNull();
});
it('a service outage can retry the identical proof without showing an unearned reward',async()=>{
 api.result.mockResolvedValueOnce({data:null,error:{message:'offline'}}).mockResolvedValue({data:{won:true,xp:75},error:null});await connect();
 await screen.findByText('Couldn’t finish checking');expect(screen.queryByRole('dialog')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Retry verification'}));await screen.findByText('Connection complete!');
 expect(api.result.mock.calls[1][0]).toEqual(api.result.mock.calls[0][0]);
});

it('can keep connecting past ten links and submits the complete route',async()=>{
 const target=14;
 api.result.mockResolvedValue({data:{won:true,xp:75},error:null});
 api.invoke.mockImplementation(async(name,{body})=>{
  if(name==='game-result')return api.result(body);
  if(body.action==='getRandomActors')return {data:{actors:[actor(1,'Actor 1'),actor(target,`Actor ${target}`)]},error:null};
  if(body.action==='getActorFilmography')return {data:{credits:[{id:100+body.actorId,type:'movie',title:`Film ${body.actorId}`,posterPath:'',character:'Character'}]},error:null};
  const current=body.movieId-100;
  return {data:{cast:[actor(current,`Actor ${current}`),actor(current+1,`Actor ${current+1}`)],castVersion:2},error:null};
 });
 render(<ProAccessContext.Provider value={planFixture('monthly')}><DailyPuzzle/></ProAccessContext.Provider>);
 const start=await screen.findByRole('button',{name:/Start game/});await waitFor(()=>expect((start as HTMLButtonElement).disabled).toBe(false));fireEvent.click(start);
 for(let id=1;id<target;id++){
  fireEvent.click(await screen.findByRole('button',{name:`Film ${id}`,exact:true}));
  fireEvent.click(await screen.findByRole('button',{name:`Actor ${id+1}${id+1===target?' Target':''}`,exact:true}));
 }
 await screen.findByText('Connection complete!');
 expect(api.result).toHaveBeenCalledTimes(1);
 expect(api.result.mock.calls[0][0].path).toHaveLength(27);
 expect(api.result.mock.calls[0][0].path.at(-1)).toEqual({type:'actor',id:target});
});

it.each(['monthly','annual'] as const)('keeps the %s ready screen free of the redundant Pro status line',async plan=>{
 render(<ProAccessContext.Provider value={planFixture(plan)}><DailyPuzzle/></ProAccessContext.Provider>);
 await screen.findByRole('button',{name:/Start game/});
 expect(screen.queryByText(/Pro · unlimited games/)).toBeNull();
 expect(screen.queryByText(/225 XP earned daily/)).toBeNull();
 expect(screen.queryByText(/free game remaining/)).toBeNull();
});
