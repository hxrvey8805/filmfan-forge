import { afterEach, expect, it, vi } from "vitest";
import { metadataQuery, factsFromBindings, listMetadata, cachedListMetadata } from "../src/lib/list-metadata";
afterEach(()=>vi.unstubAllGlobals());
it("fetches requested fields without a cast/genre Cartesian explosion or ID injection",()=>{
  const query=metadataQuery("movie",[1,1,2,NaN,-1],["genre","actor","runtime"])!;
  expect(query).toContain('VALUES ?id { "1" "2" }');
  expect(query).toContain("(wdt:P136|wdt:P31)/wdt:P279*");
  expect(query).toContain("UNION");
  expect(query).toContain("wdt:P161");
  expect(query).not.toContain("wdt:P57");
  expect(metadataQuery("tv",[1],["runtime"])).toBeNull();
});
it("collects genre ancestors, people and duration units in distinct media namespaces",()=>{
  const row=(field:string,extra:object)=>({id:{value:"1"},field:{value:field},...extra});
  const value=(label:string,id:string)=>({value:{value:label},entity:{value:"http://www.wikidata.org/entity/"+id}});
  const rows=[row("genre",value("anime television series","Q123")),row("genre",value("anime","Q1107")),row("actor",value("Someone","Q444")),row("runtime",{amount:{value:"5400"},unit:{value:"http://www.wikidata.org/entity/Q11574"}}),row("runtime",{amount:{value:"1.5"},unit:{value:"http://www.wikidata.org/entity/Q25235"}})];
  const facts=factsFromBindings("movie",[1,2],rows);
  expect(facts.get("movie:1")).toMatchObject({genres:["anime television series","anime"],actors:["Someone"],minutes:[90],entities:{genre:["Q123","Q1107"],actor:["Q444"]}});
  expect(facts.has("tv:1")).toBe(false);
  expect(facts.get("movie:2")?.genres).toEqual([]);
});
it("keeps failed batches unknown, retries and never calls a paid AI",async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(new Response("unavailable",{status:503})).mockResolvedValueOnce(Response.json({results:{bindings:[{id:{value:"777"},field:{value:"genre"},value:{value:"anime"}}]}}));
  vi.stubGlobal("fetch",fetch);
  const titles=[{id:777,type:"tv" as const,title:"Example",posterPath:""}];
  const signal=new AbortController().signal;
  expect(await listMetadata(titles,signal,["genre"])).toMatchObject({failed:true});
  const result=await listMetadata(titles,signal,["genre"]);
  expect(result.failed).toBe(false); expect(result.facts.get("tv:777")?.genres).toEqual(["anime"]);
  await listMetadata(titles,signal,["genre"]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([url])=>String(url).startsWith("https://query.wikidata.org/sparql?"))).toBe(true);
});
it("does not fetch metadata for a year-only rule",async()=>{
  const fetch=vi.fn();vi.stubGlobal("fetch",fetch);
  await listMetadata([{id:1,type:"movie",title:"Example",posterPath:""}],new AbortController().signal,[]);
  expect(fetch).not.toHaveBeenCalled();
});

const movie = (id:number) => ({id,type:"movie" as const,title:"Film " + id,posterPath:""});
const details = (ids:number[]) => Response.json({results:{bindings:ids.map(id=>({id:{value:String(id)},field:{value:"topic"},value:{value:"Christmas film"}}))}});
function delayedCatalogue() {
  const requests:{ids:number[];resolve:(response:Response)=>void;signal:AbortSignal}[]=[];
  const fetch=vi.fn((url:string, options:RequestInit)=>new Promise<Response>(resolve=>{
    const query=new URL(url).searchParams.get("query")!;
    const values=query.match(/VALUES \?id \{([^}]+)\}/)![1];
    requests.push({ids:[...values.matchAll(/"(\d+)"/g)].map(m=>Number(m[1])),resolve,signal:options.signal as AbortSignal});
  }));
  vi.stubGlobal("fetch",fetch);
  return {fetch,requests};
}
it("publishes a fast batch before a slow batch completes, and a failed batch does not block later titles",async()=>{
  const {requests}=delayedCatalogue(), progress=vi.fn();
  const titles=Array.from({length:45},(_,i)=>movie(10000+i));
  const result=listMetadata(titles,new AbortController().signal,["topic"],progress);
  await vi.waitFor(()=>expect(requests).toHaveLength(2));
  requests[1].resolve(details(requests[1].ids));
  await vi.waitFor(()=>expect(progress.mock.calls.some(([value])=>value.facts.has("movie:10020"))).toBe(true));
  expect(requests).toHaveLength(3);
  expect(cachedListMetadata(titles,["topic"]).size).toBe(20);
  requests[0].resolve(new Response("unavailable",{status:503}));
  requests[2].resolve(details(requests[2].ids));
  const finished=await result;
  expect(finished.failed).toBe(true);
  expect(finished.facts.has("movie:10044")).toBe(true);
  expect(finished.facts.has("movie:10000")).toBe(false);
  expect(finished.facts.size).toBe(25);
});
it("shares overlapping lookups and keeps them alive when one list closes",async()=>{
  const {fetch,requests}=delayedCatalogue();
  const firstController=new AbortController();
  const first=listMetadata([movie(11000),movie(11001)],firstController.signal,["topic"]);
  const cancelled=expect(first).rejects.toMatchObject({name:"AbortError"});
  const second=listMetadata([movie(11001),movie(11002)],new AbortController().signal,["topic"]);
  await vi.waitFor(()=>expect(requests.map(r=>r.ids)).toEqual([[11000,11001],[11002]]));
  firstController.abort();
  await cancelled;
  expect(requests.every(r=>!r.signal.aborted)).toBe(true);
  requests.forEach(r=>r.resolve(details(r.ids)));
  const finished=await second;
  expect([...finished.facts.keys()]).toEqual(["movie:11001","movie:11002"]);
  const progress=vi.fn();
  await listMetadata([movie(11001)],new AbortController().signal,["topic"],progress);
  expect(progress.mock.calls[0][0].facts.has("movie:11001")).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("limits all simultaneous list checks to two catalogue requests and keeps movie/TV IDs separate",async()=>{
  const {requests}=delayedCatalogue();
  const signal=new AbortController().signal;
  const work=Promise.all([
    listMetadata([movie(12000)],signal,["topic"]),
    listMetadata([{...movie(12000),type:"tv"}],signal,["topic"]),
    listMetadata([movie(12001)],signal,["topic"]),
  ]);
  await vi.waitFor(()=>expect(requests).toHaveLength(2));
  requests[0].resolve(details(requests[0].ids));
  await vi.waitFor(()=>expect(requests).toHaveLength(3));
  requests[1].resolve(details(requests[1].ids));requests[2].resolve(details(requests[2].ids));
  const results=await work;
  expect([...results[0].facts.keys()]).toEqual(["movie:12000"]);
  expect([...results[1].facts.keys()]).toEqual(["tv:12000"]);
});
it("fetches only the new addition, retaining the same verified field requirements",async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(details([13000])).mockResolvedValueOnce(details([13001]));
  vi.stubGlobal("fetch",fetch);
  const signal=new AbortController().signal;
  await listMetadata([movie(13000)],signal,["topic"]);
  await listMetadata([movie(13000),movie(13001)],signal,["topic"]);
  const query=new URL(fetch.mock.calls[1][0]).searchParams.get("query")!;
  expect(query).toContain('VALUES ?id { "13001" }');
  expect(query).not.toContain('"13000"');
  expect(cachedListMetadata([movie(13000)],["actor"]).size).toBe(0);
});
it("publishes a new title while an older shared lookup is pending, and retains it if the older lookup fails",async()=>{
  const {requests}=delayedCatalogue(), progress=vi.fn(), signal=new AbortController().signal;
  const older=listMetadata([movie(14000)],signal,["topic"]);
  const updated=listMetadata([movie(14000),movie(14001)],signal,["topic"],progress);
  await vi.waitFor(()=>expect(requests).toHaveLength(2));
  requests[1].resolve(details([14001]));
  await vi.waitFor(()=>expect(progress.mock.calls.some(([value])=>value.facts.has("movie:14001"))).toBe(true));
  requests[0].resolve(new Response("failed",{status:503}));
  const result=await updated;await older;
  expect(result.failed).toBe(true);
  expect([...result.facts.keys()]).toEqual(["movie:14001"]);
});
it("promotes the list being opened ahead of queued background checks without duplicating its request",async()=>{
  const {requests}=delayedCatalogue(), signal=new AbortController().signal;
  const background=[15000,15001,15002,15003].map(id=>listMetadata([movie(id)],signal,["topic"],undefined,"background"));
  const opened=listMetadata([movie(15003)],signal,["topic"]);
  await vi.waitFor(()=>expect(requests.map(r=>r.ids)).toEqual([[15000],[15001]]));
  requests[0].resolve(details([15000]));
  await vi.waitFor(()=>expect(requests).toHaveLength(3));
  expect(requests[2].ids).toEqual([15003]);
  requests[2].resolve(details([15003]));
  expect((await opened).facts.has("movie:15003")).toBe(true);
  await vi.waitFor(()=>expect(requests).toHaveLength(4));
  requests[1].resolve(details([15001]));requests[3].resolve(details([15002]));
  await Promise.all(background);
  expect(requests).toHaveLength(4);
});
