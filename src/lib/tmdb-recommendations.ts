import { titleKey, uniqueTitles, type LibraryTitle } from './home-lists';
import { recommendationSeeds, rankRecommendations, type RecommendationFeed, type RecommendationSeed } from './recommendations';

export type MediaFilter = 'all' | 'movie' | 'tv';

export { normaliseTmdbRecommendations } from '../../supabase/functions/_shared/tmdb-recommendations';

export function filterRecommendations(titles: LibraryTitle[], filter: MediaFilter): LibraryTitle[] {
  let upcoming = 0;
  const today = new Date().toISOString().slice(0,10);
  return titles.filter(title => {
    if (filter !== 'all' && title.type !== filter) return false;
    if (title.releaseDate && title.releaseDate > today && ++upcoming > 3) return false;
    return true;
  }).slice(0, 20);
}

export async function loadRecommendationFeeds(
  favourites: LibraryTitle[], watchlist: LibraryTitle[], excluded: Set<string>,
  fetchTitles: (title: LibraryTitle) => Promise<LibraryTitle[]>,
  fetchUpcoming?: (title: LibraryTitle) => Promise<LibraryTitle[]>,
): Promise<{ feeds: RecommendationFeed[]; failed: number }> {
  let failed = 0;
  async function load(seeds: RecommendationSeed[]) {
    const results = await Promise.all(seeds.map(async seed => {
      try { return { ...seed, titles:await fetchTitles(seed.title) }; }
      catch (error) {
        if ((error as Error)?.name === 'AbortError') throw error;
        failed += 1; return null;
      }
    }));
    return results.filter((feed): feed is RecommendationFeed => feed !== null);
  }
  const futureSeeds = (['movie','tv'] as const).flatMap(type=>uniqueTitles(favourites.filter(title=>title.type===type)).slice(0,3));
  const upcoming = fetchUpcoming ? Promise.all(futureSeeds.map(async title => {
    try { return {title, source:'favourite' as const, kind:'upcoming' as const, titles:await fetchUpcoming(title)}; }
    catch(error) { if ((error as Error)?.name === 'AbortError') throw error; failed += 1; return null; }
  })) : Promise.resolve([]);
  const regular = Promise.all((['movie', 'tv'] as const).map(async type => {
    const favs = favourites.filter(title => title.type === type);
    const watch = watchlist.filter(title => title.type === type);
    const primary = recommendationSeeds(favs, watch);
    const feeds = await load(primary);
    // An empty/small provider feed can still fall back to other saved titles.
    if (rankRecommendations(feeds, excluded).length < 20) {
      const used = new Set(primary.map(seed => titleKey(seed.title)));
      const extras = recommendationSeeds([], watch).filter(seed => !used.has(titleKey(seed.title))).slice(0, 3);
      feeds.push(...await load(extras));
    }
    return feeds;
  }));
  const [groups, future] = await Promise.all([regular, upcoming]);
  return { feeds:[...groups.flat(), ...future.filter((feed): feed is NonNullable<typeof feed> => feed !== null)], failed };
}
