import type { LibraryTitle } from '@/lib/home-lists';

export async function livePreviewRecommendations(title:LibraryTitle, signal:AbortSignal, kind:'recommendations'|'upcoming'='recommendations'):Promise<LibraryTitle[]> {
  const query = new URLSearchParams({type:title.type,id:String(title.id)});
  const response = await fetch(`/__preview/tmdb/${kind}?${query}`,{signal,credentials:'omit'});
  if (!response.ok) throw Error('Recommendations unavailable');
  const data = await response.json();
  if (data.source !== 'tmdb' || data.seed?.id !== title.id || data.seed?.type !== title.type || !Array.isArray(data.titles) || (kind==='upcoming'&&data.kind!=='upcoming')) {
    throw Error('Invalid recommendations');
  }
  return data.titles;
}
