import { titleKey, uniqueTitles, type LibraryTitle } from './home-lists';

export type RecommendationSeed = { title: LibraryTitle; source: 'favourite' | 'watchlist' };
export type RecommendationFeed = RecommendationSeed & { titles: LibraryTitle[]; kind?: 'upcoming' };
export type Recommendation = { title: LibraryTitle; because: RecommendationSeed };

export function recommendationSeeds(favourites: LibraryTitle[], watchlist: LibraryTitle[]): RecommendationSeed[] {
  const first = uniqueTitles(favourites).slice(0, 5);
  const seen = new Set(first.map(titleKey));
  // Three or more favourites are enough to lead alone. Otherwise supplement
  // a small favourites shelf, or use up to five Watchlist titles for a new user.
  const fallback = first.length < 3
    ? uniqueTitles(watchlist).filter(title => !seen.has(titleKey(title))).slice(0, first.length ? 3 - first.length : 5)
    : [];
  return [...first.map(title => ({ title, source: 'favourite' as const })),
    ...fallback.map(title => ({ title, source: 'watchlist' as const }))];
}

function rankFeeds(feeds: RecommendationFeed[], excluded: Set<string>): Recommendation[] {
  const candidates = new Map<string, Recommendation & { weight: number; order: number }>();
  const seeds = new Set(feeds.map(feed => titleKey(feed.title)));
  const usedFeeds = new Set<string>();
  for (const feed of feeds) {
    const feedKey = titleKey(feed.title);
    if (usedFeeds.has(feedKey)) continue;
    usedFeeds.add(feedKey);
    uniqueTitles(feed.titles).forEach((title, index) => {
      const key = titleKey(title);
      if (excluded.has(key) || seeds.has(key)) return;
      const weight = (feed.source === 'favourite' ? 3 : 1) * (1 - index / (feed.titles.length + 1) * .5);
      const existing = candidates.get(key);
      if (existing) {
        existing.weight += weight;
        if (feed.source === 'favourite' && existing.because.source !== 'favourite') existing.because = feed;
      } else candidates.set(key, { title, because: feed, weight, order: candidates.size });
    });
  }
  const remaining = [...candidates.values()], picks: Recommendation[] = [], counts = new Map<string, number>();
  // Give the strongest matches priority, while spreading a row across seeds
  // instead of filling it from a single favourite when other matches exist.
  const priority = (pick: typeof remaining[number]) => pick.weight / (1 + (counts.get(titleKey(pick.because.title)) ?? 0) * .55);
  while (remaining.length) {
    remaining.sort((a, b) => priority(b) - priority(a) || a.order - b.order);
    const pick = remaining.shift()!;
    picks.push({ title: pick.title, because: pick.because });
    const source = titleKey(pick.because.title);
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return picks;
}

export function rankRecommendations(feeds: RecommendationFeed[], excluded: Set<string>): Recommendation[] {
  const upcoming = rankFeeds(feeds.filter(feed => feed.kind === 'upcoming' && feed.source === 'favourite'), excluded);
  const upcomingKeys = new Set(upcoming.map(pick => titleKey(pick.title)));
  const regular = rankFeeds(feeds.filter(feed => !feed.kind), excluded).filter(pick => !upcomingKeys.has(titleKey(pick.title)));
  // A few upcoming matches among the usual picks, not an upcoming-only carousel.
  const result: Recommendation[] = [];
  while (regular.length || upcoming.length) {
    result.push(...regular.splice(0, 5));
    if (upcoming.length) result.push(upcoming.shift()!);
  }
  return result;
}
