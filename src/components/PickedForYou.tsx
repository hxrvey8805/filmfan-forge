import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { MoveTitleMenu } from './MoveTitleMenu';
import PosterRow from './PosterRow';
import { usePosterOrder } from '@/hooks/use-poster-order';
import { titleKey, type LibraryTitle } from '@/lib/home-lists';
import { rankRecommendations, type RecommendationFeed } from '@/lib/recommendations';
import { filterRecommendations, type MediaFilter } from '@/lib/tmdb-recommendations';
import { preserveShownPicks, readRecommendationPins, rememberShownPicks } from '@/lib/recommendation-pins';
import './picked-for-you.css';

type Props = {
  feeds: RecommendationFeed[];
  library: LibraryTitle[];
  storageKey: string;
  onOpen: (title: LibraryTitle) => void;
  onSave: (title: LibraryTitle, shelf: 'watchlist' | 'watched') => Promise<() => Promise<void>>;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  basis?: 'favourite' | 'watchlist';
};

export function PickedForYou({ feeds, library, storageKey, onOpen, onSave, loading=false, error=false, onRetry, basis }: Props) {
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
  const [pinned,setPinned] = useState(() => readRecommendationPins(pinKey));
  const [pending, setPending] = useState<string | null>(null);
  const [filter,setFilter] = useState<MediaFilter>('all');
  const busy = useRef(false);
  const [notice, setNotice] = useState<{ text: string; undo: () => Promise<void> } | null>(null);
  useEffect(() => {
    if (!notice || pending) return;
    const timer = window.setTimeout(() => setNotice(current => current === notice ? null : current), 10000);
    return () => window.clearTimeout(timer);
  }, [notice, pending]);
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
    const next = rememberShownPicks(pinned,picks,excluded);
    if (JSON.stringify(next) === JSON.stringify(pinned)) return;
    setPinned(next);
    try { localStorage.setItem(pinKey,JSON.stringify(next)); } catch { /* Retain this session if device storage is full. */ }
  },[visibleSignature,pinKey,excluded,pinned]);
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
      setNotice({ text: `Hidden “${title.title}”`, undo: async () => {
        const next = new Set(dismissedRef.current); next.delete(key); remember(next);
      } });
    } catch { toast.error('Couldn’t save that choice on this device. Please try again.'); }
  }
  async function save(title: LibraryTitle, shelf: 'watchlist' | 'watched') {
    if (busy.current) return;
    busy.current = true; setPending(titleKey(title));
    try {
      const undoSave = await onSave(title, shelf);
      setSaved(previous => new Set([...previous, titleKey(title)]));
      setNotice({ text: `Added “${title.title}” to ${shelf === 'watched' ? 'Watched' : 'Watchlist'}`, undo: async () => {
        await undoSave();
        setSaved(previous => { const next = new Set(previous); next.delete(titleKey(title)); return next; });
      } });
    } catch { toast.error('Couldn’t add this title. Your picks are unchanged.'); }
    finally { busy.current = false; setPending(null); }
  }
  async function undo() {
    if (!notice || busy.current) return;
    busy.current = true; setPending('undo');
    try { await notice.undo(); setNotice(null); }
    catch { toast.error('Couldn’t undo that change. Please try again.'); }
    finally { busy.current = false; setPending(null); }
  }
  const feedback = notice && <div className="picked-feedback" role="status">
    <span>{notice.text}</span><button type="button" disabled={pending !== null} onClick={() => void undo()}><Undo2 size={15} />{pending === 'undo' ? 'Undoing…' : 'Undo'}</button>
    <button type="button" aria-label="Dismiss recommendation confirmation" disabled={pending !== null} onClick={() => setNotice(null)}><X size={17} /></button>
  </div>;
  return <section id="picked-for-you" className="picked-section" aria-labelledby={heading} aria-busy={loading}>
    <h2 id={heading} ref={headingRef} tabIndex={-1} className="text-xl sm:text-2xl font-semibold tracking-tight">Picked by your Geek</h2>
    <p className="picked-intro">{feeds.length || picks.length || basis ? basedOnFavourites ? 'Inspired by your favourites.' : 'Inspired by your Watchlist.' : loading||error ? 'Inspired by your saved titles.' : 'Save a few favourites to find your next watch.'}</p>
    {loading && picks.length===0 && <p className="picked-message" role="status">Finding your next watch…</p>}
    {error && <div className="picked-message">{picks.length?'Some recommendations couldn’t load.':'Couldn’t load recommendations.'} <button type="button" className="text-primary" onClick={onRetry}>Try again</button></div>}
    {(!loading||picks.length>0) && <PosterRow title="Recommendations" items={picks} onPosterClick={onOpen}
      filterValue={filter} onFilterChange={value=>setFilter(value as MediaFilter)}
      actionsDisabled={pending!==null} onReorder={pending?undefined:ordered.reorder}
      onMoveRequest={(title,anchor)=>setOptions({title,anchor})}
      emptyMessage={filter==='all' ? 'Add more favourites or Watchlist titles for fresh picks.' : `Add ${filter==='tv'?'TV shows':'movies'} to your favourites or Watchlist for more picks.`} />}
    {feedback}
    {options && <MoveTitleMenu request={{ ...options, source:'recommendations', targets:[
      { id:'shelf:watchlist', label:'Add to Watchlist' }, { id:'shelf:watched', label:'Add to Watched' },
    ] }} onClose={() => setOptions(null)}
      onMove={target => { const title=options.title; setOptions(null); void save(title,target.id === 'shelf:watched' ? 'watched' : 'watchlist'); }}
      onNotInterested={() => { dismiss(options.title); setOptions(null); }}
      fallbackFocus={() => headingRef.current} />}
  </section>;
}
