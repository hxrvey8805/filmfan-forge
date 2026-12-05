// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { supabase } from '../src/preview/client';

it('blocks AI and purchase calls without using the network', async () => {
  const network = vi.spyOn(globalThis, 'fetch');
  try {
    for (const name of ['spoiler-free-companion', 'create-payment-intent', 'actor-connect', 'sort-by-custom-filter']) {
      const result = await supabase.functions.invoke(name);
      expect(result.error).toBeTruthy();
      expect(result.data).toBeNull();
    }
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); }
});

it('the isolated preview retains one round and its deadline across a module reload',async()=>{
 const id='00000000-0000-4000-8000-000000000057';
 const first=await supabase.rpc('start_cinegeek_game',{p_game:id,p_start:1,p_target:4});
 vi.resetModules();const reopened=await import('../src/preview/client');
 const resumed=await reopened.supabase.rpc('start_cinegeek_game',{p_game:id,p_start:1,p_target:4});
 expect(resumed.data).toEqual(first.data);
});

it('preview pack redemptions debit sample XP once and add an openable pack without network calls',async()=>{
 const network=vi.spyOn(globalThis,'fetch');
 try{
  vi.resetModules();const {supabase:preview}=await import('../src/preview/client');
  const initial=await preview.rpc('get_cinegeek_access');
  for(const type of ['actor','director']){
   const args={p_request:crypto.randomUUID(),p_item:`pack:${type}`};
   const bought=await preview.rpc('redeem_cinegeek_xp',args);
   expect(bought.error).toBeNull();
   expect(await preview.rpc('redeem_cinegeek_xp',args)).toEqual(bought);
   const packId=(bought.data as {packId:string}).packId;
   const opened=await preview.functions.invoke('open-pack',{body:{packId}});
   expect(opened.error).toBeNull();
   expect(opened.data).toMatchObject({packType:type,person:{name:expect.any(String)}});
  }
  const balance=await preview.rpc('get_cinegeek_access');
  expect((balance.data as {xp:number}).xp).toBe((initial.data as {xp:number}).xp-300);
  expect(network).not.toHaveBeenCalled();
 }finally{network.mockRestore();}
});
