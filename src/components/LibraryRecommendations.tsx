import { useEffect, useRef, useState } from 'react';
import { PickedForYou } from '@/components/PickedForYou';
import { homeListKey, listChangeEvent, readLists } from '@/lib/home-list-storage';
import { type LibraryTitle } from '@/lib/home-lists';
import type { RecommendationFeed } from '@/lib/recommendations';
import { loadRecommendationFeeds } from '@/lib/tmdb-recommendations';
import { titleKey } from '@/lib/home-lists';
import { saveRecommendedTitle } from '@/lib/recommendation-service';
import { placePosterFirst } from '@/lib/poster-order';
import { toast } from 'sonner';

export type RecommendationFetch = (title:LibraryTitle,signal:AbortSignal,kind?:'recommendations'|'upcoming')=>Promise<LibraryTitle[]>;
type Props = { viewer:string; favourites:LibraryTitle[]; watchlist:LibraryTitle[]; library:LibraryTitle[];
  fetchTitles:RecommendationFetch; storagePrefix?:string; onRefresh:()=>Promise<void>; onOpen:(title:LibraryTitle)=>void };

export function LibraryRecommendations({ viewer, favourites, watchlist, library, onRefresh, onOpen, fetchTitles, storagePrefix='cinegeek.picked.v1' }: Props) {
  const [personal, setPersonal] = useState<LibraryTitle[]>([]);
  const [result,setResult] = useState<{signature:string;feeds:RecommendationFeed[];failed:number}>({signature:'',feeds:[],failed:0});
  const [loading,setLoading] = useState(true);
  const [retry,setRetry] = useState(0);
  const lastRequest=useRef(0);
  // Home unmounts when changing tabs, so mounting refreshes the reserve pool.
  // Returning from another app/window also checks it, without polling or
  // discarding displayed picks. The server shares a fifteen-minute cache.
  useEffect(() => {
    const refresh=()=>{
      if(document.visibilityState==='hidden'||Date.now()-lastRequest.current<60_000)return;
      lastRequest.current=Date.now();setRetry(value=>value+1);
    };
    window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',refresh);
    return()=>{window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  // Object identities change while Home refreshes; only changed title seeds
  // should start a new request. Cancel/ignore older answers after a shelf edit.
  const signature=JSON.stringify([viewer,favourites.map(titleKey),watchlist.map(titleKey)]);
  useEffect(() => {
    const controller=new AbortController(); let current=true;
    lastRequest.current=Date.now();
    setLoading(true);
    loadRecommendationFeeds(favourites,watchlist,new Set([...library,...personal].map(titleKey)),
      title=>fetchTitles(title,controller.signal),
      title=>fetchTitles(title,controller.signal,'upcoming')).then(next=>{
        if(current)setResult({signature,...next});
      }).catch(()=>{
        if(current)setResult({signature,feeds:[],failed:1});
      }).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;controller.abort();};
  },[signature,retry]);
  useEffect(() => {
    const read = () => { try { setPersonal(readLists(homeListKey(viewer)).flatMap(list => list.mode === 'manual' ? list.titles : [])); } catch { setPersonal([]); } };
    read(); window.addEventListener(listChangeEvent,read); window.addEventListener('storage',read);
    return () => {window.removeEventListener(listChangeEvent,read);window.removeEventListener('storage',read);};
  },[viewer]);
  async function save(title:LibraryTitle, shelf:'watchlist'|'watched') {
    await saveRecommendedTitle(viewer,title,shelf);
    try { placePosterFirst(viewer,'shelf:'+shelf,title); }
    catch { toast.error('Title saved, but its position couldn’t be saved on this device.'); }
    await onRefresh();
  }
  async function refreshRecommendations() {
    await onRefresh();
    setRetry(value=>value+1);
  }

  return <PickedForYou key={viewer} storageKey={`${storagePrefix}.${viewer}`}
    feeds={result.signature===signature?result.feeds:[]} loading={loading||result.signature!==signature}
    basis={favourites.length?'favourite':watchlist.length?'watchlist':undefined}
    error={result.signature===signature&&result.failed>0} onRetry={()=>setRetry(value=>value+1)}
    onRefresh={refreshRecommendations}
    library={[...library,...personal]} onSave={save} onOpen={onOpen} />;
}
