type Kind='recommendations'|'upcoming';
type Query={type:'movie'|'tv';id:number;kind:Kind};
type Dependencies={authenticate:(req:Request)=>Promise<string|null>;ownsSeed:(req:Request,user:string,query:Query)=>Promise<boolean>;
  catalogue:(type:Query['type'],id:number,kind:Kind)=>Promise<unknown>;now?:()=>number};
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});

export function createRecommendationsHandler({authenticate,ownsSeed,catalogue,now=Date.now}:Dependencies) {
  // Bounded per-instance burst guard; no private library data is retained.
  const requests=new Map<string,{until:number;count:number}>();
  return async(req:Request)=>{
    if(req.method==='OPTIONS')return new Response(null,{headers});
    if(req.method!=='POST')return reply(405,{error:'Method not allowed'});
    try {
      const user=await authenticate(req);
      if(!user)return reply(401,{error:'Open CineGeek to continue.'});
      if(Number(req.headers.get('content-length'))>1024)return reply(413,{error:'Request too large'});
      const text=await req.text();
      if(text.length>1024)return reply(413,{error:'Request too large'});
      let body:unknown;try{body=JSON.parse(text);}catch{return reply(400,{error:'Invalid request'});}
      const q=body as Query;
      if(!q||!['movie','tv'].includes(q.type)||!Number.isSafeInteger(q.id)||q.id<=0||q.id>2147483647||
        !['recommendations','upcoming'].includes(q.kind))return reply(400,{error:'Choose a valid saved title.'});
      const time=now();
      for(const [id,limit] of requests)if(limit.until<=time)requests.delete(id);
      const limit=requests.get(user)??{until:time+60_000,count:0};
      if(limit.count>=60||(!requests.has(user)&&requests.size>=1000))return reply(429,{error:'Please try again shortly.'});
      limit.count++;requests.set(user,limit);
      // Caller identity comes only from Auth. RLS plus this explicit owner filter
      // prevents one guest/account from using another person's library as seeds.
      if(!await ownsSeed(req,user,q))return reply(403,{error:'Choose a title from your Favourites or Watchlist.'});
      return reply(200,await catalogue(q.type,q.id,q.kind));
    }catch{return reply(503,{error:'Recommendations are unavailable. Please retry.'});}
  };
}
