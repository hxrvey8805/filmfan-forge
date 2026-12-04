import { expect, it } from 'vitest';
import { recommendationSeeds, rankRecommendations } from '../src/lib/recommendations';
import { titleKey, type LibraryTitle } from '../src/lib/home-lists';
const t=(id:number,type:'movie'|'tv'='movie'):LibraryTitle=>({id,type,title:`Title ${id}`,posterPath:''});
it('uses favourites alone when there are at least three, with at most five distinct seeds',()=>{
 const seeds=recommendationSeeds([t(1),t(1),t(2),t(3),t(4),t(5),t(6)],[t(9)]);
 expect(seeds.map(s=>s.title.id)).toEqual([1,2,3,4,5]);expect(seeds.every(s=>s.source==='favourite')).toBe(true);
});
it('supplements a small favourites shelf and falls back to Watchlist when there are no favourites',()=>{
 expect(recommendationSeeds([t(1)],[t(1),t(2),t(3),t(4)]).map(s=>[s.title.id,s.source])).toEqual([[1,'favourite'],[2,'watchlist'],[3,'watchlist']]);
 expect(recommendationSeeds([],Array.from({length:8},(_,i)=>t(i))).map(s=>s.title.id)).toEqual([0,1,2,3,4]);
 expect(recommendationSeeds([],[])).toEqual([]);
});
it('excludes library, dismissed and source titles; deduplicates films but keeps movie and TV identities separate',()=>{
 const feeds=[{title:t(1),source:'favourite' as const,titles:[t(1),t(2),t(2),t(3),t(3,'tv'),t(4)]}];
 expect(rankRecommendations(feeds,new Set(['movie:2','movie:4'])).map(p=>titleKey(p.title))).toEqual(['movie:3','tv:3']);
});
it('favourites lead, repeated feeds cannot inflate rankings, and the pool spreads across available interests',()=>{
 const favourite={title:t(1),source:'favourite' as const,titles:Array.from({length:10},(_,i)=>t(i+10))};
 const watch={title:t(2),source:'watchlist' as const,titles:Array.from({length:10},(_,i)=>t(i+30))};
 const picks=rankRecommendations([favourite,watch],new Set());
 expect(picks[0].because.source).toBe('favourite');
 expect(picks.slice(0,6).some(p=>p.because.source==='watchlist')).toBe(true);
 expect(rankRecommendations([favourite,watch,favourite],new Set())).toEqual(picks);
});
it('backfills a dismissed pick and restores the original deterministic order after Undo',()=>{
 const feed={title:t(1),source:'favourite' as const,titles:Array.from({length:25},(_,i)=>t(i+10))};
 const before=rankRecommendations([feed],new Set());
 const after=rankRecommendations([feed],new Set([titleKey(before[0].title)]));
 expect(after.slice(0,6).map(p=>p.title.id)).toEqual([11,12,13,14,15,16]);
 expect(rankRecommendations([feed],new Set())).toEqual(before);
});
