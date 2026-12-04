import { titleKey, uniqueTitles, type LibraryTitle } from './home-lists';
import { filterRecommendations, type MediaFilter } from './tmdb-recommendations';

/** Only cards already offered to this viewer are retained across refreshes. */
export function readRecommendationPins(key: string): LibraryTitle[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(value)) return [];
    return uniqueTitles(value.slice(0,500).filter((title): title is LibraryTitle =>
      title && Number.isSafeInteger(title.id) && title.id > 0 && ['movie','tv'].includes(title.type) &&
      typeof title.title === 'string' && title.title.length > 0 && title.title.length <= 200 &&
      typeof title.posterPath === 'string' && (!title.posterPath || /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/[\w-]+\.(jpg|png|webp)$/.test(title.posterPath)) &&
      (title.year === undefined || Number.isInteger(title.year)) &&
      (title.releaseDate === undefined || /^\d{4}-\d{2}-\d{2}$/.test(title.releaseDate))));
  } catch { return []; }
}

export function preserveShownPicks(pinned: LibraryTitle[], fresh: LibraryTitle[]): LibraryTitle[] {
  const latest = new Map(fresh.map(title => [titleKey(title),title]));
  // Update artwork/dates without replacing or shuffling someone's unsaved pick.
  return uniqueTitles([...pinned.map(title => latest.get(titleKey(title)) ?? title), ...fresh]);
}

export function rememberShownPicks(pinned: LibraryTitle[], visible: LibraryTitle[], excluded:Set<string>): LibraryTitle[] {
  const all = uniqueTitles([...pinned,...visible]);
  // Keep unsaved choices, plus recent excluded cards for removal/Undo restoration.
  const recentExcluded = new Set(all.filter(title => excluded.has(titleKey(title))).slice(-40).map(titleKey));
  return all.filter(title => !excluded.has(titleKey(title)) || recentExcluded.has(titleKey(title)));
}

/** Explicit refresh rotates only the selected media; navigation never calls this. */
export function refreshShownPicks(pinned: LibraryTitle[], fresh: LibraryTitle[], visible: LibraryTitle[], filter: MediaFilter, excluded: Set<string>, recent: string[] = []): LibraryTitle[] | null {
  const matches = (title: LibraryTitle) => filter === 'all' || title.type === filter;
  const previous = new Set(visible.map(titleKey));
  const available = uniqueTitles(fresh).filter(title => matches(title) && !excluded.has(titleKey(title)));
  const lastSeen = new Map(recent.map((key,index)=>[key,index]));
  // Explore the rest of the matching pool before cycling back to older batches.
  const unseen = available.filter(title => !previous.has(titleKey(title)))
    .sort((a,b)=>(lastSeen.get(titleKey(a))??-1)-(lastSeen.get(titleKey(b))??-1));
  const replacements = filterRecommendations([...unseen, ...available.filter(title => previous.has(titleKey(title)))], filter);
  if (!replacements.some(title => !previous.has(titleKey(title)))) return null;
  let index = 0;
  // Hidden media retain their positions and custom order wherever possible.
  const next = pinned.flatMap(title => matches(title) ? index < replacements.length ? [replacements[index++]] : [] : [title]);
  return uniqueTitles([...next, ...replacements.slice(index)]);
}
