import { expect, it, vi } from 'vitest';
import { filterRecommendations, loadRecommendationFeeds, normaliseTmdbRecommendations } from '../src/lib/tmdb-recommendations';
import { titleKey, type LibraryTitle } from '../src/lib/home-lists';
const t=(id:number,type:'movie'|'tv'='movie'):LibraryTitle=>({id,type,title:`Title ${id}`,posterPath:''});
const twenty=(offset=100,type:'movie'|'tv'='movie')=>Array.from({length:20},(_,i)=>t(offset+i,type));

it('normalises provider movies and TV, rejects adult/invalid records and untrusted poster paths',()=>{
 const movie={id:1,title:'  First  ',release_date:'2020-01-02',poster_path:'/abc.jpg'};
 const rows=normaliseTmdbRecommendations({results:[movie,movie,{...movie,id:2,adult:true},{...movie,id:-1},{...movie,id:3,media_type:'tv'},
  {...movie,id:4,title:''},{...movie,id:5,poster_path:'https://other.test/a.jpg',release_date:'bad'},null]},'movie');
 expect(rows).toEqual([{...t(1),title:'First',year:2020,releaseDate:'2020-01-02',posterPath:'https://image.tmdb.org/t/p/w500/abc.jpg'},
  {...t(5),title:'First',year:undefined,posterPath:''}]);
 expect(normaliseTmdbRecommendations({results:[{id:8,name:'TV',first_air_date:'2005-01-01',poster_path:null}]},'tv'))
  .toEqual([{...t(8,'tv'),title:'TV',year:2005,releaseDate:'2005-01-01'}]);
 expect(()=>normaliseTmdbRecommendations({error:'no results'},'movie')).toThrow('Invalid catalogue response');
});

it('filters before taking twenty so TV is available even when twenty movies rank first',()=>{
 const titles=[...twenty(),...twenty(200,'tv')];
 expect(filterRecommendations(titles,'all')).toEqual(twenty());
 expect(filterRecommendations(titles,'movie')).toEqual(twenty());
 expect(filterRecommendations(titles,'tv')).toEqual(twenty(200,'tv'));
});

it('loads each media type independently, favouring favourites and using TV Watchlist when needed',async()=>{
 const fetcher=vi.fn(async(title:LibraryTitle)=>twenty(title.id*100,title.type));
 const result=await loadRecommendationFeeds([t(1),t(2),t(3)],[t(4),t(5,'tv')],new Set(),fetcher);
 expect(fetcher.mock.calls.map(([title])=>titleKey(title))).toEqual(['movie:1','movie:2','movie:3','tv:5']);
 expect(result.feeds.map(feed=>[titleKey(feed.title),feed.source])).toEqual([
  ['movie:1','favourite'],['movie:2','favourite'],['movie:3','favourite'],['tv:5','watchlist']]);
 expect(result.failed).toBe(0);
});

it('fills insufficient favourite results from Watchlist, accounting for already saved titles',async()=>{
 const fetcher=vi.fn(async(title:LibraryTitle)=>title.id<4?[t(99)]:twenty());
 const result=await loadRecommendationFeeds([t(1),t(2),t(3)],[t(4)],new Set(['movie:99']),fetcher);
 expect(result.feeds.at(-1)?.source).toBe('watchlist');
 expect(fetcher.mock.calls.map(([title])=>title.id)).toEqual([1,2,3,4]);
});

it('uses only Watchlist without favourites, and makes no requests without saved seeds',async()=>{
 const fetcher=vi.fn(async()=>twenty());
 const result=await loadRecommendationFeeds([],[t(1),t(2)],new Set(),fetcher);
 expect(result.feeds.every(feed=>feed.source==='watchlist')).toBe(true);
 fetcher.mockClear();expect(await loadRecommendationFeeds([],[],new Set(),fetcher)).toEqual({feeds:[],failed:0});
 expect(fetcher).not.toHaveBeenCalled();
});

it('retains successful feeds after partial failure and propagates cancellation',async()=>{
 const result=await loadRecommendationFeeds([t(1),t(2),t(3)],[],new Set(),async title=>{
  if(title.id===2)throw Error('offline');return twenty(title.id*100);
 });
 expect(result.feeds.map(feed=>feed.title.id)).toEqual([1,3]);expect(result.failed).toBe(1);
 await expect(loadRecommendationFeeds([t(1)],[],new Set(),async()=>{throw new DOMException('Cancelled','AbortError');}))
  .rejects.toMatchObject({name:'AbortError'});
});

it('gets upcoming matches from favourites only and does not lose regular results if discovery fails',async()=>{
 const future=vi.fn(async(title:LibraryTitle)=>{
  if(title.id===2)throw Error('provider unavailable');return [t(title.id+1000,title.type)];
 });
 const result=await loadRecommendationFeeds([t(1),t(2),t(3),t(4),t(5,'tv')],[t(6)],new Set(),async title=>twenty(title.id*100,title.type),future);
 expect(future.mock.calls.map(([title])=>titleKey(title))).toEqual(['movie:1','movie:2','movie:3','tv:5']);
 expect(result.feeds.filter(feed=>feed.kind==='upcoming').map(feed=>feed.title.id)).toEqual([1,3,5]);
 expect(result.failed).toBe(1);expect(result.feeds.some(feed=>!feed.kind)).toBe(true);
 future.mockClear();await loadRecommendationFeeds([],[t(6)],new Set(),async()=>twenty(),future);
 expect(future).not.toHaveBeenCalled();
});

it('limits coming-soon titles to three per filtered row and fills the remaining slots',()=>{
 const future=twenty(1000).map(title=>({...title,releaseDate:'2099-01-01'}));
 const result=filterRecommendations([...future,...twenty()],'movie');
 expect(result).toHaveLength(20);expect(result.filter(title=>title.releaseDate)).toHaveLength(3);
});
