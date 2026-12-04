import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { MoveTitleMenu } from './MoveTitleMenu';
import PosterRow from './PosterRow';
import { usePosterOrder } from '@/hooks/use-poster-order';
import { readPosterOrder } from '@/lib/poster-order';
import { titleKey, type LibraryTitle } from '@/lib/home-lists';
import { rankRecommendations, type RecommendationFeed } from '@/lib/recommendations';
import { filterRecommendations, type MediaFilter } from '@/lib/tmdb-recommendations';
import { preserveShownPicks, readRecommendationPins, rememberShownPicks, refreshShownPicks } from '@/lib/recommendation-pins';
import './picked-for-you.css';

type Props = {
  feeds: RecommendationFeed[];
  library: LibraryTitle[];
  storageKey: string;
  onOpen: (title: LibraryTitle) => void;
  onSave: (title: LibraryTitle, shelf: 'watchlist' | 'watched') => Promise<unknown>;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onRefresh?: () => void | Promise<unknown>;
  basis?: 'favourite' | 'watchlist';
};

export function PickedForYou({ feeds, library, storageKey, onOpen, onSave, loading=false, error=false, onRetry, onRefresh, basis }: Props) {
  const heading = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [options, setOptions] = useState<{ title: LibraryTitle; anchor: HTMLElement } | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    try { const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]'); return new Set(Array.isArray(saved) ? saved.filter(k => typeof k === 'string') : []); }
    catch { return new Set(); }
  });
  const dismissedRef = useRef(dismissed);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const pinKey = `${storageKey}.shown.v1`;
  const refreshHistoryKey = `${storageKey}.refreshed.v1`;
  const [pinned,setPinned] = useState(() => readRecommendationPins(pinKey));
  const [pending, setPending] = useState<string | null>(null);
  const [filter,setFilter] = useState<MediaFilter>('all');
  const [refreshPending,setRefreshPending] = useState(false);
  const refreshRequest = useRef<{filter:MediaFilter;visible:LibraryTitle[];feeds:RecommendationFeed[]}|null>(null);
  const busy = useRef(false);
  const libraryKeys = library.map(titleKey).join('|');
  useEffect(() => {
    // The library becomes authoritative once a save is reflected in its props.
    // A later removal must not be masked forever by an optimistic saved flag.
    const acknowledged = new Set(libraryKeys.split('|'));
    setSaved(previous => {
      const next = new Set([...previous].filter(key => !acknowledged.has(key)));
      return next.size === previous.size ? previous : next;
    });
  },[libraryKeys,saved]);
  const ranked = useMemo(() => rankRecommendations(feeds,new Set()).map(pick=>pick.title),[feeds]);
  const excluded = useMemo(() => new Set([...library.map(titleKey),...dismissed,...saved]),[library,dismissed,saved]);
  const held = useMemo(() => preserveShownPicks(pinned,ranked).slice(0,pinned.length).filter(title => !excluded.has(titleKey(title))),[pinned,ranked,excluded]);
  // Reuse library order persistence, scoped to this viewer's recommendation key.
  const ordered=usePosterOrder(held,storageKey,'picked-by-geek');
  // Ordering applies to shown cards, not unseen candidates. A newly discovered
  // upcoming match can fill a gap instead of sitting behind an old reserve pool.
  const picks=filterRecommendations(preserveShownPicks(ordered.titles,ranked).filter(title=>!excluded.has(titleKey(title))),filter);
  const visibleSignature = JSON.stringify(picks);
  useEffect(() => {
    if (refreshPending) return;
    const next = rememberShownPicks(pinned,picks,excluded);
    if (JSON.stringify(next) === JSON.stringify(pinned)) return;
    setPinned(next);
    try { localStorage.setItem(pinKey,JSON.stringify(next)); } catch { /* Retain this session if device storage is full. */ }
  },[visibleSignature,pinKey,excluded,pinned,refreshPending]);
  useEffect(() => {
    const request = refreshRequest.current;
    if (!request || loading || feeds === request.feeds) return;
    refreshRequest.current = null;
    if (!error) {
      const recent = readPosterOrder(refreshHistoryKey);
      const next = refreshShownPicks(preserveShownPicks(ordered.titles,pinned),ranked,request.visible,request.filter,excluded,recent);
      if (next) {
        try {
          const previous = new Set(request.visible.map(titleKey));
          localStorage.setItem(refreshHistoryKey,JSON.stringify([...recent.filter(key=>!previous.has(key)),...previous].slice(-500)));
          localStorage.setItem(pinKey,JSON.stringify(next));
          ordered.replaceOrder(next);
          setPinned(next);
        } catch { toast.error('Couldn’t save fresh picks on this device. Your current choices are kept.'); }
      } else toast.info('No new picks right now. Your current choices are kept.');
    }
    setRefreshPending(false);
  },[feeds,loading,error,ranked,excluded,pinned,ordered,pinKey,refreshHistoryKey]);
  async function refreshPicks() {
    if (!onRefresh || refreshRequest.current || loading) return;
    refreshRequest.current = {filter,visible:picks,feeds};
    setRefreshPending(true);
    try { await onRefresh(); }
    catch (error) { refreshRequest.current=null;setRefreshPending(false);throw error; }
  }
  const relevantFeeds=feeds.filter(feed=>filter==='all'||feed.title.type===filter);
  const basedOnFavourites=(relevantFeeds.length?relevantFeeds:feeds).some(feed=>feed.source==='favourite') || (!feeds.length && basis==='favourite');

  function remember(next: Set<string>) {
    localStorage.setItem(storageKey, JSON.stringify([...next]));
    dismissedRef.current = next; setDismissed(next);
  }
  function dismiss(title: LibraryTitle) {
    if (busy.current) return;
    const key = titleKey(title);
    try {
      remember(new Set([...dismissedRef.current, key]));
    } catch { toast.error('Couldn’t save that choice on this device. Please try again.'); }
  }
  async function save(title: LibraryTitle, shelf: 'watchlist' | 'watched') {
    if (busy.current) return;
    busy.current = true; setPending(titleKey(title));
    try {
      await onSave(title, shelf);
      setSaved(previous => new Set([...previous, titleKey(title)]));
    } catch { toast.error('Couldn’t add this title. Your picks are unchanged.'); }
    finally { busy.current = false; setPending(null); }
  }
  return <section id="picked-for-you" className="picked-section" aria-labelledby={heading} aria-busy={loading}>
    <h2 id={heading} ref={headingRef} tabIndex={-1} className="text-xl sm:text-2xl font-semibold tracking-tight">Picked by your Geek</h2>
    <p className="picked-intro">{feeds.length || picks.length || basis ? basedOnFavourites ? 'Inspired by your favourites.' : 'Inspired by your Watchlist.' : loading||error ? 'Inspired by your saved titles.' : 'Save a few favourites to find your next watch.'}</p>
    {loading && picks.length===0 && <p className="picked-message" role="status">Finding your next watch…</p>}
    {error && <div className="picked-message">{picks.length?'Some recommendations couldn’t load.':'Couldn’t load recommendations.'} <button type="button" className="text-primary" onClick={onRetry}>Try again</button></div>}
    {(!loading||picks.length>0) && <PosterRow title="Recommendations" items={picks} onPosterClick={onOpen}
      filterValue={filter} onFilterChange={value=>setFilter(value as MediaFilter)}
      onRefresh={onRefresh?refreshPicks:undefined} refreshing={loading||refreshPending}
      actionsDisabled={pending!==null||refreshPending} onReorder={pending||refreshPending?undefined:ordered.reorder}
      onMoveRequest={(title,anchor)=>setOptions({title,anchor})}
      emptyMessage={filter==='all' ? 'Add more favourites or Watchlist titles for fresh picks.' : `Add ${filter==='tv'?'TV shows':'movies'} to your favourites or Watchlist for more picks.`} />}
    {options && <MoveTitleMenu request={{ ...options, source:'recommendations', targets:[
      { id:'shelf:watchlist', label:'Add to Watchlist' }, { id:'shelf:watched', label:'Add to Watched' },
    ] }} onClose={() => setOptions(null)}
      onMove={target => { const title=options.title; setOptions(null); void save(title,target.id === 'shelf:watched' ? 'watched' : 'watchlist'); }}
      onNotInterested={() => { dismiss(options.title); setOptions(null); }}
      fallbackFocus={() => headingRef.current} />}
  </section>;
}
