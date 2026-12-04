import {expect,it,vi} from 'vitest';
import {createRecommendationsHandler} from '../supabase/functions/_shared/recommendations-http';
const body={type:'movie',id:37799,kind:'recommendations'};
const request=(data:unknown=body,token='guest-a')=>new Request('https://example.test',{method:'POST',headers:{authorization:token},body:JSON.stringify(data)});
const fixture=()=>{
 const authenticate=vi.fn(async(req:Request)=>req.headers.get('authorization')||null);
 const ownsSeed=vi.fn(async(_req:Request,user:string,q:{id:number;kind:string})=>user==='guest-a'&&q.id===37799);
 const catalogue=vi.fn(async()=>({source:'tmdb',titles:[]}));
 let now=0;
 const handler=createRecommendationsHandler({authenticate,ownsSeed,catalogue,now:()=>now});
 return {handler,authenticate,ownsSeed,catalogue,advance:()=>{now+=60_001;}};
};
it('requires a verified user including a guest, before any library or provider access',async()=>{
 const f=fixture();expect((await f.handler(request(body,''))).status).toBe(401);
 expect(f.ownsSeed).not.toHaveBeenCalled();expect(f.catalogue).not.toHaveBeenCalled();
});
it('derives identity from authentication and denies seeds belonging to another account',async()=>{
 const f=fixture();expect((await f.handler(request({...body,user_id:'guest-a'},'guest-b'))).status).toBe(403);
 expect(f.ownsSeed).toHaveBeenCalledWith(expect.any(Request),'guest-b',expect.anything());expect(f.catalogue).not.toHaveBeenCalled();
 expect((await f.handler(request())).status).toBe(200);expect(f.catalogue).toHaveBeenCalledWith('movie',37799,'recommendations');
});
it.each([null,{...body,id:-1},{...body,id:1.2},{...body,id:2147483648},{...body,type:'person'},{...body,kind:'../../private'}])('rejects invalid request %j before provider access',async data=>{
 const f=fixture();expect((await f.handler(request(data))).status).toBe(400);expect(f.catalogue).not.toHaveBeenCalled();
});
it('handles preflight, methods, oversized and malformed input',async()=>{
 const f=fixture();expect((await f.handler(new Request('https://example.test',{method:'OPTIONS'}))).status).toBe(200);
 expect((await f.handler(new Request('https://example.test'))).status).toBe(405);
 expect((await f.handler(request('x'.repeat(1025)))).status).toBe(413);
 expect((await f.handler(new Request('https://example.test',{method:'POST',headers:{authorization:'guest-a'},body:'{'}))).status).toBe(400);
 expect(f.catalogue).not.toHaveBeenCalled();
});
it('limits bursts and recovers after the window without changing another viewer quota',async()=>{
 const f=fixture();for(let i=0;i<60;i++)expect((await f.handler(request())).status).toBe(200);
 expect((await f.handler(request())).status).toBe(429);expect(f.catalogue).toHaveBeenCalledTimes(60);
 expect((await f.handler(request(body,'guest-b'))).status).toBe(403);
 f.advance();expect((await f.handler(request())).status).toBe(200);
});
it('sanitises auth, database and provider exceptions',async()=>{
 const f=fixture();f.catalogue.mockRejectedValue(Error('secret-key'));
 const response=await f.handler(request());expect(response.status).toBe(503);expect(await response.text()).not.toContain('secret-key');
});
