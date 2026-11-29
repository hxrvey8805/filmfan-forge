import {it,expect} from 'vitest';
import {focusTitle,officialRuntime,runtimePath} from '../supabase/functions/_shared/focus-runtime';
import {retiredCompanionResponse,COMPANION_CHAT_ENABLED} from '../supabase/functions/_shared/companion-retired';
it('uses the exact movie or episode runtime; never a show average or invented default',()=>{
 expect(runtimePath(focusTitle({mediaType:'tv',titleId:98,season:2,episode:10})!)).toBe('tv/98/season/2/episode/10');
 expect(runtimePath(focusTitle({mediaType:'movie',titleId:98,season:50,episode:50})!)).toBe('movie/98');
 expect(officialRuntime({runtime:90})).toBe(90);
 for(const value of [{runtime:0},{runtime:-1},{runtime:'90'},{runtime:1.5},{episode_run_time:[45]},null])expect(officialRuntime(value)).toBeNull();
 for(const value of [{mediaType:'tv',titleId:98,season:1},{mediaType:'tv',titleId:98,season:1,episode:0},{mediaType:'movie',titleId:'98'}])expect(focusTitle(value)).toBeNull();
});
it('retired chat has a non-billing response for older clients',async()=>{
 expect(COMPANION_CHAT_ENABLED).toBe(false);const response=retiredCompanionResponse();
 expect(response.status).toBe(410);expect(await response.json()).toMatchObject({code:'companion_retired',questionUsed:false});
});
