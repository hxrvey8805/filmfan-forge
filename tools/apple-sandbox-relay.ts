import {sandboxHttpHandler} from './apple-sandbox-http.ts';

// Keeps the already-installed test client's URL and Apple's Sandbox webhook
// stable. The Node service performs the unchanged authentication, Apple
// verification and database delivery. This relay never grants access itself.
export function sandboxNodeRelay(config: {projectRef:string;supabaseUrl:string;nodeUrl:string;enabled:boolean},
  send: typeof fetch = fetch) {
  if (!config.enabled || config.projectRef !== 'lpvyfqnxkhqmyviiqjim'
    || config.supabaseUrl !== 'https://lpvyfqnxkhqmyviiqjim.supabase.co') throw Error('Isolated Sandbox required');
  const target = new URL(config.nodeUrl);
  if (target.protocol !== 'https:' || target.username || target.password || target.port
    || target.search || target.hash || target.pathname !== '/'
    || !/^cinegeek-apple-sandbox(?:-[a-z0-9]+)?\.onrender\.com$/.test(target.hostname)) throw Error('Unapproved test host');
  const forward = async (req:Request) => {
    const reader = req.body?.getReader();
    if (!reader) return Response.json({error:'receipt_required'}, {status:400});
    const chunks:Uint8Array[]=[];let size=0;
    const cancel = () => { void reader.cancel().catch(()=>{}); };
    req.signal.addEventListener('abort',cancel,{once:true});
    try {
      req.signal.throwIfAborted();
      while (true) {
        const {done,value}=await reader.read();req.signal.throwIfAborted();if(done)break;
        size+=value.byteLength;
        if(size>30000){await reader.cancel();return Response.json({error:'receipt_too_large'},{status:413});}
        chunks.push(value);
      }
    } finally {req.signal.removeEventListener('abort',cancel);reader.releaseLock();}
    const body=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}
    const headers=new Headers();
    for(const name of ['authorization','content-type','origin']) {
      const value=req.headers.get(name);if(value)headers.set(name,value);
    }
    const upstream=await send(new URL(new URL(req.url).pathname,target).href,{
      method:'POST',headers,body,signal:req.signal,redirect:'error',
    });
    if (!upstream.ok || !upstream.headers.get('content-type')?.startsWith('application/json')) {
      await upstream.body?.cancel();
      return Response.json({error:'purchase_verification_pending'},{status:upstream.ok?503:upstream.status});
    }
    return new Response(upstream.body,{status:upstream.status,headers:{'Content-Type':'application/json'}});
  };
  return sandboxHttpHandler({purchase:forward,notification:forward});
}
