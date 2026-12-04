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
