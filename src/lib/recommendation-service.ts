import { supabase } from '@/integrations/supabase/client';
import type { LibraryTitle } from './home-lists';

export async function fetchRecommendations(title:LibraryTitle,signal:AbortSignal,kind:'recommendations'|'upcoming'='recommendations'):Promise<LibraryTitle[]> {
  const {data,error}=await supabase.functions.invoke('title-recommendations',{body:{type:title.type,id:title.id,kind},signal});
  if(signal.aborted)throw new DOMException('Cancelled','AbortError');
  if(error||data?.source!=='tmdb'||data.seed?.id!==title.id||data.seed?.type!==title.type||!Array.isArray(data.titles))throw Error('Recommendations unavailable');
  return data.titles;
}

/** Guests and registered viewers use the same owner-scoped library and RLS. */
export async function saveRecommendedTitle(viewer:string,title:LibraryTitle,shelf:'watchlist'|'watched') {
  const assertViewer=async()=>{
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||user?.id!==viewer)throw Error('Your session changed. Please reopen Home.');
  };
  await assertViewer();
  const {data:existing,error:readError}=await supabase.from('user_titles').select('id').eq('user_id',viewer).eq('title_id',title.id).eq('type',title.type);
  if(readError)throw readError;
  if(existing?.length)throw Error('This title is already saved.');
  const id=crypto.randomUUID();
  const {error}=await supabase.from('user_titles').insert({id,user_id:viewer,title_id:title.id,type:title.type,
    title:title.title,year:title.year,poster_path:title.posterPath,list_type:shelf});
  if(error)throw error;
  return async()=>{
    await assertViewer();
    // A concurrent shelf move must not be undone by deleting the moved title.
    const {data,error}=await supabase.from('user_titles').delete().eq('id',id).eq('user_id',viewer).eq('list_type',shelf).select('id').maybeSingle();
    if(error||!data)throw Error('This title has changed since it was saved.');
  };
}
