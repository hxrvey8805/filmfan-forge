// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {supabase as preview} from '../src/preview/client';
import {fetchRecommendations,saveRecommendedTitle} from '../src/lib/recommendation-service';
vi.mock('@/integrations/supabase/client',async()=>import('../src/preview/client'));
const title={id:9999901,title:'Recommendation test',type:'movie' as const,posterPath:''};
let viewer:string;
beforeEach(async()=>{viewer=(await preview.auth.signInWithPassword()).data.user.id;await preview.from('user_titles').delete().eq('title_id',title.id);});
afterEach(async()=>{vi.restoreAllMocks();await preview.from('user_titles').delete().eq('title_id',title.id);await preview.auth.signOut();localStorage.clear();});
it.each(['watchlist','watched'] as const)('saves %s to the authenticated library and undo removes only its own insertion',async shelf=>{
 const undo=await saveRecommendedTitle(viewer,title,shelf);
 const rows=(await preview.from('user_titles').select().eq('user_id',viewer).eq('title_id',title.id)).data;
 expect(rows).toHaveLength(1);expect(rows[0].list_type).toBe(shelf);
 await undo();expect((await preview.from('user_titles').select().eq('title_id',title.id)).data).toHaveLength(0);
});
it('rejects an account change before save and before undo',async()=>{
 await expect(saveRecommendedTitle('another-viewer',title,'watchlist')).rejects.toThrow('session changed');
 const undo=await saveRecommendedTitle(viewer,title,'watchlist');await preview.auth.signOut();
 await expect(undo()).rejects.toThrow('session changed');
});
it('refuses duplicates and protects a title moved elsewhere after saving',async()=>{
 const undo=await saveRecommendedTitle(viewer,title,'watchlist');
 await expect(saveRecommendedTitle(viewer,title,'watched')).rejects.toThrow('already saved');
 await preview.from('user_titles').update({list_type:'watched'}).eq('title_id',title.id);
 await expect(undo()).rejects.toThrow('changed');expect((await preview.from('user_titles').select().eq('title_id',title.id)).data[0].list_type).toBe('watched');
});
it('uses the authenticated function client without transmitting an owner id or credentials in its body',async()=>{
 const invoke=vi.spyOn(preview.functions,'invoke').mockResolvedValue({data:{source:'tmdb',seed:{id:title.id,type:title.type},titles:[title]},error:null});
 const signal=new AbortController().signal;
 expect(await fetchRecommendations(title,signal)).toEqual([title]);
 expect(invoke).toHaveBeenCalledWith('title-recommendations',{body:{type:'movie',id:title.id,kind:'recommendations'},signal});
});
it('rejects stale, failed and cancelled responses',async()=>{
 const invoke=vi.spyOn(preview.functions,'invoke').mockResolvedValue({data:{source:'tmdb',seed:{id:1,type:'movie'},titles:[]},error:null});
 await expect(fetchRecommendations(title,new AbortController().signal)).rejects.toThrow('unavailable');
 invoke.mockResolvedValue({data:null,error:new Error('unavailable')});
 const controller=new AbortController();controller.abort();await expect(fetchRecommendations(title,controller.signal)).rejects.toMatchObject({name:'AbortError'});
});
