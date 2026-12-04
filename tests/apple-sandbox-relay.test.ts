import {expect,it,vi} from 'vitest';
import {sandboxNodeRelay} from '../tools/apple-sandbox-relay';
const config={enabled:true,projectRef:'lpvyfqnxkhqmyviiqjim',supabaseUrl:'https://lpvyfqnxkhqmyviiqjim.supabase.co',nodeUrl:'https://cinegeek-apple-sandbox.onrender.com/'};
const request=(body='{"signedPayload":"test-only"}',headers:Record<string,string>={})=>new Request('https://test.invalid/apple-sandbox/notifications',{
 method:'POST',headers:{'Content-Type':'application/json',...headers},body});
it('forwards only the receipt and required auth headers to the configured host',async()=>{
 const send=vi.fn<typeof fetch>(async()=>Response.json({acknowledged:true,test:true}));
 const response=await sandboxNodeRelay(config,send)(request(undefined,{Cookie:'private-cookie',Authorization:'Bearer test-only','x-api-key':'do-not-forward'}));
 expect(response.status).toBe(200);expect(send).toHaveBeenCalledOnce();
 const [url,init]=send.mock.calls[0];expect(url).toBe(`${config.nodeUrl}apple-sandbox/notifications`);
 const headers=new Headers(init!.headers);expect(headers.get('authorization')).toBe('Bearer test-only');
 expect(headers.has('cookie')).toBe(false);expect(headers.has('x-api-key')).toBe(false);expect(init!.redirect).toBe('error');
 expect(new TextDecoder().decode(init!.body as Uint8Array)).toBe('{"signedPayload":"test-only"}');
});
it.each(['http://cinegeek-apple-sandbox.onrender.com/','https://cinegeek-apple-sandbox.onrender.com.attacker.invalid/',
 'https://attacker.invalid/','https://user@cinegeek-apple-sandbox.onrender.com/','https://cinegeek-apple-sandbox.onrender.com/?key=secret'])
 ('refuses unapproved host %s',nodeUrl=>expect(()=>sandboxNodeRelay({...config,nodeUrl})).toThrow());
it('cannot be initialized for the live CineGeek project',()=>{
 expect(()=>sandboxNodeRelay({...config,projectRef:'pginaazhujdtcjonxjrh',supabaseUrl:'https://pginaazhujdtcjonxjrh.supabase.co'})).toThrow();
});
it('rejects oversized receipts before contacting the host',async()=>{
 const send=vi.fn<typeof fetch>();const response=await sandboxNodeRelay(config,send)(request('x'.repeat(30001)));
 expect(response.status).toBe(413);expect(send).not.toHaveBeenCalled();
});
it('does not relay production-origin requests, operator routes or redirects',async()=>{
 const send=vi.fn<typeof fetch>(async()=>{throw Error('redirect blocked');});const handle=sandboxNodeRelay(config,send);
 expect((await handle(request(undefined,{Origin:'https://cinegeek.lovable.app'}))).status).toBe(403);
 expect((await handle(new Request('https://test.invalid/apple-sandbox/grant',{method:'POST',body:'{}'}))).status).toBe(404);
 expect(send).not.toHaveBeenCalled();expect((await handle(request())).status).toBe(503);
});
it('turns hosting error pages into a failed verification without exposing their contents',async()=>{
 const send=vi.fn<typeof fetch>(async()=>new Response('hosting secret stack',{status:200,headers:{'Content-Type':'text/html'}}));
 const response=await sandboxNodeRelay(config,send)(request());expect(response.status).toBe(503);
 expect(await response.json()).toEqual({error:'purchase_verification_pending'});
});
