import { describe, it, expect } from 'vitest';
import { actorRoundDay, readActorRound, saveActorRound, type ActorRound } from '../src/lib/actor-connect-round';

const now = Date.parse('2026-12-04T23:59:59Z');
const round = (count = 2): ActorRound => ({day: actorRoundDay(now), choicesUsed: count,
  actors: [{id:1,name:'Start',profilePath:''},{id:2,name:'Target',profilePath:'/target.jpg'}], gameId:null, spent:false});
const storage = () => {const data = new Map<string,string>(); return {
  getItem: (key:string) => data.get(key) ?? null,
  setItem: (key:string,value:string) => {data.set(key,value);},
};};
describe('Actor Connect saved picker', () => {
  it.each([1,2,3])('restores choice %i without changing the pair or remaining shuffles', count => {
    const saved=storage();saveActorRound('guest-a',round(count),saved);
    expect(readActorRound('guest-a',saved,now)).toEqual(round(count));
  });
  it('keeps a played choice consumed after restarting, including the last choice', () => {
    const saved=storage();const state={...round(3),gameId:'00000000-0000-4000-8000-000000000001',spent:true};
    saveActorRound('guest-a',state,saved);expect(readActorRound('guest-a',saved,now)).toEqual(state);
  });
  it('keeps the original request identity when a start response was interrupted', () => {
    const saved=storage();const state={...round(),gameId:'00000000-0000-4000-8000-000000000001'};
    saveActorRound('guest-a',state,saved);expect(readActorRound('guest-a',saved,now)).toEqual(state);
  });
  it('never restores another account’s picker, including a new guest', () => {
    const saved=storage();saveActorRound('guest-a',round(),saved);expect(readActorRound('guest-b',saved,now)).toBeNull();
  });
  it('starts a fresh daily picker at UTC midnight without deleting another account’s state', () => {
    const saved=storage();saveActorRound('guest-a',round(3),saved);
    expect(readActorRound('guest-a',saved,now+1000)).toBeNull();
    expect(readActorRound('guest-a',saved,now)).toEqual(round(3));
  });
  it.each(['not json',JSON.stringify({...round(),choicesUsed:0}),JSON.stringify({...round(),choicesUsed:4}),
    JSON.stringify({...round(),actors:[round().actors[0],round().actors[0]]}),JSON.stringify({...round(),spent:true})])('rejects corrupt state %s',value=>{
    const saved=storage();saved.setItem('cinegeek:actor-connect:v1:guest-a',value);expect(readActorRound('guest-a',saved,now)).toBeNull();
  });
  it('keeps Pro choices across UTC midnight when explicitly requested',()=>{
    const saved=storage();saveActorRound('pro',round(3),saved);
    expect(readActorRound('pro',saved,now+1000,true)).toEqual(round(3));
  });
  it('discards damaged progress without resetting the valid pair and count',()=>{
    const saved=storage();const state={...round(3),gameId:'00000000-0000-4000-8000-000000000001',spent:true,
      progress:{expiresAt:'invalid',path:[],view:'filmography',phase:'playing'}};
    saved.setItem('cinegeek:actor-connect:v1:pro',JSON.stringify(state));
    expect(readActorRound('pro',saved,now)).toEqual({...round(3),gameId:state.gameId,spent:true});
  });
  it('reports a storage failure rather than claiming the turn is saved',()=>{
    expect(()=>saveActorRound('guest-a',round(),{setItem(){throw new Error('Storage full');}})).toThrow('Storage full');
  });
});
