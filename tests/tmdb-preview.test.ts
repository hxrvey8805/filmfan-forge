import { expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createTmdbPreviewHandler } from '../scripts/tmdb-preview';
type Handler=ReturnType<typeof createTmdbPreviewHandler>;
async function request(handler:Handler,url='/__preview/tmdb/recommendations?type=movie&id=1',method='GET',headers:Record<string,string>={host:'127.0.0.1:5191'}) {
 let status=0,body='',responseHeaders:unknown;
 const next=vi.fn();
 const res={writeHead:(code:number,h:unknown)=>{status=code;responseHeaders=h;},end:(text:string)=>{body=text;}};
 await handler({url,method,headers} as IncomingMessage,res as unknown as ServerResponse,next);
 return {status,body,data:body?JSON.parse(body):null,headers:responseHeaders,next};
}
const payload=(page=1)=>new Response(JSON.stringify({total_pages:8,results:[{id:page,title:`Movie ${page}`,release_date:'2020-01-01',poster_path:'/a.jpg'}]}));

it('requests only two catalogue pages, deduplicates concurrent requests and caches results for fifteen minutes',async()=>{
 let now=1000;const key=vi.fn(async()=>'private-test-key');
 const fetcher=vi.fn(async(url:URL)=>payload(Number(url.searchParams.get('page'))));
 const handler=createTmdbPreviewHandler({key,fetcher:fetcher as unknown as typeof fetch,now:()=>now});
 const [a,b]=await Promise.all([request(handler),request(handler)]);
 expect(a.status).toBe(200);expect(a.data).toEqual(b.data);expect(a.data.source).toBe('tmdb');expect(a.data.titles).toHaveLength(2);
 expect(fetcher).toHaveBeenCalledTimes(2);expect(key).toHaveBeenCalledTimes(1);
 expect(fetcher.mock.calls.map(([url])=>[url.origin,url.pathname,url.searchParams.get('page')])).toEqual([
  ['https://api.themoviedb.org','/3/movie/1/recommendations','1'],['https://api.themoviedb.org','/3/movie/1/recommendations','2']]);
 expect(a.body).not.toContain('private-test-key');expect(a.headers).toMatchObject({'Cache-Control':'no-store'});
 await request(handler);expect(fetcher).toHaveBeenCalledTimes(2);
 now+=15*60*1000+1;await request(handler);expect(fetcher).toHaveBeenCalledTimes(4);
});

it('rejects writes, non-local hosts, cross-origin callers and invalid catalogue queries before reading credentials',async()=>{
 const key=vi.fn(async()=>'private-test-key'),fetcher=vi.fn();
 const handler=createTmdbPreviewHandler({key,fetcher});
 expect((await request(handler,undefined,'POST')).status).toBe(405);
 expect((await request(handler,undefined,'GET',{host:'evil.test'})).status).toBe(403);
 expect((await request(handler,undefined,'GET',{host:'127.0.0.1:5191',origin:'https://evil.test'})).status).toBe(403);
 for(const query of ['type=person&id=1','type=movie&id=-1','type=movie&id=1.2','type=movie&id=2147483648','type=tv&id=x']) {
  expect((await request(handler,`/__preview/tmdb/recommendations?${query}`)).status).toBe(400);
 }
 expect(key).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
 expect((await request(handler,'/dashboard')).next).toHaveBeenCalledTimes(1);
});

it('sanitises failed upstream requests and permits a later retry without caching the error',async()=>{
 const fetcher=vi.fn().mockRejectedValueOnce(Error('https://api.themoviedb.org/?api_key=private-test-key'))
  .mockResolvedValueOnce(new Response(JSON.stringify({total_pages:1,results:[]})));
 const handler=createTmdbPreviewHandler({key:async()=>'private-test-key',fetcher});
 const failed=await request(handler);expect(failed.status).toBe(502);expect(failed.body).not.toContain('private-test-key');
 const retry=await request(handler);expect(retry.status).toBe(200);expect(retry.data.titles).toEqual([]);
});

it.each(['movie','tv'] as const)('discovers only future %s titles matching favourite genres and language',async type=>{
 const now=Date.parse('2026-12-04T12:00:00Z');
 const date=type==='movie'?'release_date':'first_air_date';
 const name=type==='movie'?'title':'name';
 const row={id:10,[name]:'Future match',[date]:'2027-02-01',genre_ids:[18,80],original_language:'en',poster_path:'/match.jpg',overview:'A story.'};
 const fetcher=vi.fn(async(url:URL)=>new Response(JSON.stringify(url.pathname.includes('discover')?{results:[row,
  {...row,id:11,[date]:'2026-12-04'},{...row,id:12,[date]:'2028-01-01'},{...row,id:13,[date]:''},
  {...row,id:14,genre_ids:[18]},{...row,id:15,original_language:'fr'},{...row,id:16,adult:true},
  {...row,id:17,poster_path:null},{...row,id:18,overview:''}]}:{genres:[{id:18},{id:80}],original_language:'en'})));
 const handler=createTmdbPreviewHandler({key:async()=>'private-test-key',fetcher:fetcher as unknown as typeof fetch,now:()=>now});
 const result=await request(handler,`/__preview/tmdb/upcoming?type=${type}&id=1`);
 expect(result.status).toBe(200);expect(result.data.kind).toBe('upcoming');expect(result.data.titles.map((t:{id:number})=>t.id)).toEqual([10]);
 const url=fetcher.mock.calls[1][0];expect(url.pathname).toBe(`/3/discover/${type}`);
 expect(url.searchParams.get('with_genres')).toBe('18,80');expect(url.searchParams.get('with_original_language')).toBe('en');
 expect(url.searchParams.get(`${type==='movie'?'primary_release_date':'first_air_date'}.gte`)).toBe('2026-12-05');
 expect(result.body).not.toContain('private-test-key');
});

it('does not send broad upcoming queries when a favourite has no matching metadata',async()=>{
 const fetcher=vi.fn(async()=>new Response(JSON.stringify({genres:[],original_language:'en'})));
 const handler=createTmdbPreviewHandler({key:async()=>'private-test-key',fetcher});
 const result=await request(handler,'/__preview/tmdb/upcoming?type=movie&id=1');
 expect(result.data.titles).toEqual([]);expect(fetcher).toHaveBeenCalledTimes(1);
});
