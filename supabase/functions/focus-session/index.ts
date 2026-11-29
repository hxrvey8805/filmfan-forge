import {serve} from 'https://deno.land/std@0.168.0/http/server.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {focusTitle,officialRuntime,runtimePath} from '../_shared/focus-runtime.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Content-Type':'application/json'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers});
  if(req.method!=='POST')return reply({error:'Method not allowed'},405);
  try {
    const userClient=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:req.headers.get('Authorization')??''}}});
    const {data:{user},error}=await userClient.auth.getUser();
    if(error||!user)return reply({error:'Sign in to start Focus.'},401);
    const body=await req.json(),title=focusTitle(body);
    if(!title||typeof body.session!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.session))return reply({error:'Choose a movie or episode first.'},400);
    const key=Deno.env.get('TMDB_API_KEY');
    if(!key)return reply({error:'Runtime lookup is unavailable. Please try again.'},503);
    const response=await fetch(`https://api.themoviedb.org/3/${runtimePath(title)}?api_key=${encodeURIComponent(key)}`,{signal:AbortSignal.timeout(10000)});
    if(!response.ok)return reply({error:'Could not verify this title’s runtime. Please try again.'},503);
    const runtime=officialRuntime(await response.json());
    if(body.action==='runtime')return reply({runtimeMinutes:runtime});
    if(body.action!=='start')return reply({error:'Unknown action'},400);
    const service=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const result=await service.rpc('start_cinegeek_focus',{p_user:user.id,p_session:body.session,p_media:title.mediaType,p_title:title.titleId,p_season:title.season,p_episode:title.episode,p_runtime:runtime});
    if(result.error)return reply({error:'Could not start your Focus session. Please try again.'},409);
    return reply(result.data);
  }catch{return reply({error:'Focus could not connect. Please try again.'},503);}
});
