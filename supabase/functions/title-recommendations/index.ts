import {serve} from 'https://deno.land/std@0.168.0/http/server.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {createTmdbRecommendationCatalogue} from '../_shared/tmdb-recommendations.ts';
import {createRecommendationsHandler} from '../_shared/recommendations-http.ts';
const client=(req:Request)=>createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{
  global:{headers:{Authorization:req.headers.get('Authorization')??''}},auth:{persistSession:false,autoRefreshToken:false},
});
serve(createRecommendationsHandler({
  authenticate:async req=>{
    const {data:{user},error}=await client(req).auth.getUser();
    return error?null:user?.id??null; // Anonymous guests also have verified Auth IDs.
  },
  ownsSeed:async(req,user,query)=>{
    const {data,error}=await client(req).from('user_titles').select('id').eq('user_id',user)
      .eq('title_id',query.id).eq('type',query.type).in('list_type',query.kind==='upcoming'?['favourite']:['favourite','watchlist']).limit(1);
    if(error)throw error;
    return !!data?.length;
  },
  catalogue:createTmdbRecommendationCatalogue({key:async()=>Deno.env.get('TMDB_API_KEY')??''}),
}));
