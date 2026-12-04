import { titleKey, uniqueTitles, type LibraryTitle } from './home-lists';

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
