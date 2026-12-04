export type CatalogueTitle = {id:number;type:'movie'|'tv';title:string;posterPath:string;year?:number;releaseDate?:string};
type LibraryTitle = CatalogueTitle;
const uniqueTitles = (titles:CatalogueTitle[]) => [...new Map(titles.map(title=>[`${title.type}:${title.id}`,title])).values()];
/** Accept catalogue data, never provider HTML, adult titles or arbitrary image URLs. */
export function normaliseTmdbRecommendations(data: unknown, type: 'movie' | 'tv'): LibraryTitle[] {
  const rows = (data as { results?: unknown[] })?.results;
  if (!Array.isArray(rows)) throw new Error('Invalid catalogue response');
  return uniqueTitles(rows.flatMap(value => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    const name = type === 'movie' ? row.title : row.name;
    if (!Number.isSafeInteger(row.id) || Number(row.id) <= 0 || row.adult === true ||
      (row.media_type && row.media_type !== type) || typeof name !== 'string' || !name.trim()) return [];
    const date = type === 'movie' ? row.release_date : row.first_air_date;
    const year = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Number(date.slice(0, 4)) : undefined;
    const poster = typeof row.poster_path === 'string' && /^\/[\w-]+\.(jpg|png|webp)$/.test(row.poster_path)
      ? `https://image.tmdb.org/t/p/w500${row.poster_path}` : '';
    return [{ id:Number(row.id), type, title:name.trim().slice(0,200), year, posterPath:poster,
      ...(year ? {releaseDate:date as string} : {}) }];
  }));
}

const ttl = 15 * 60 * 1000;
type Dependencies = { key: () => Promise<string>; fetcher?: typeof fetch; now?: () => number };

/** Public catalogue cache only. User libraries and tokens are never cached here. */
export function createTmdbRecommendationCatalogue({ key, fetcher = fetch, now = Date.now }: Dependencies) {
  const cache = new Map<string, { expires:number; value:unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  async function provider(path:string, params:Record<string,string>, credential:string) {
    const url = new URL(`https://api.themoviedb.org/3/${path}`);
    for (const [key,value] of Object.entries({language:'en-GB',...params,api_key:credential})) url.searchParams.set(key,value);
    const response = await fetcher(url,{signal:AbortSignal.timeout(8000),redirect:'error'});
    if (!response.ok) throw Error('Catalogue unavailable');
    return await response.json() as Record<string,unknown>;
  }
  async function comingSoon(type:'movie'|'tv',id:number) {
    const credential=(await key()).trim();
    if(!credential)throw Error('Catalogue unavailable');
    const detail=await provider(`${type}/${id}`,{},credential);
    const genres=Array.isArray(detail.genres) ? detail.genres.map(g=>(g as {id?:number})?.id)
      .filter((id):id is number=>Number.isSafeInteger(id)&&Number(id)>0).slice(0,2) : [];
    const language=typeof detail.original_language==='string'&&/^[a-z]{2}$/.test(detail.original_language) ? detail.original_language : '';
    const titles:LibraryTitle[]=[];
    if(genres.length&&language&&detail.adult!==true) {
      const start=new Date(now());start.setUTCDate(start.getUTCDate()+1);
      const end=new Date(now());end.setUTCDate(end.getUTCDate()+180);
      const from=start.toISOString().slice(0,10), until=end.toISOString().slice(0,10);
      const date=type==='movie'?'primary_release_date':'first_air_date';
      const data=await provider(`discover/${type}`,{with_genres:genres.join(','),with_original_language:language,
        [`${date}.gte`]:from,[`${date}.lte`]:until,include_adult:'false',sort_by:'popularity.desc',page:'1',
        ...(type==='tv'?{include_null_first_air_dates:'false'}:{include_video:'false'})},credential);
      if(!Array.isArray(data.results))throw Error('Catalogue unavailable');
      // Validate the provider's date and matching signals as well as the query.
      const matching=data.results.filter(row=>{
        const r=row as Record<string,unknown>;
        const candidateGenres=r?.genre_ids;
        return r && Array.isArray(candidateGenres)&&genres.every(genre=>candidateGenres.includes(genre)) &&
          r.original_language===language && typeof r.overview==='string' && r.overview.trim().length>0;
      });
      titles.push(...normaliseTmdbRecommendations({results:matching},type).filter(title=>
        title.id!==id && title.posterPath && title.releaseDate && title.releaseDate>=from && title.releaseDate<=until).slice(0,6));
    }
    return {source:'tmdb',kind:'upcoming',seed:{id,type},fetchedAt:new Date(now()).toISOString(),titles};
  }
  async function catalogue(type:'movie'|'tv', id:number) {
    const credential = (await key()).trim();
    if (!credential) throw Error('Catalogue unavailable');
    let titles: LibraryTitle[] = [];
    for (let page = 1; page <= 2; page++) {
      const url = new URL(`https://api.themoviedb.org/3/${type}/${id}/recommendations`);
      url.searchParams.set('language','en-GB'); url.searchParams.set('page',String(page));
      url.searchParams.set('api_key',credential);
      const response = await fetcher(url, { signal:AbortSignal.timeout(8000), redirect:'error' });
      if (!response.ok) throw Error('Catalogue unavailable');
      const data = await response.json();
      titles = uniqueTitles([...titles, ...normaliseTmdbRecommendations(data,type)]);
      const totalPages = (data as {total_pages?:unknown}).total_pages;
      if (typeof totalPages !== 'number' || !Number.isInteger(totalPages) || totalPages <= page) break;
    }
    return { source:'tmdb', seed:{id,type}, fetchedAt:new Date(now()).toISOString(), titles };
  }
  return async (type:'movie'|'tv',id:number,kind:'recommendations'|'upcoming') => {
    const cacheKey=`${kind}:${type}:${id}`;
    const hit=cache.get(cacheKey);
    if(hit&&hit.expires>now())return hit.value;
    let request=pending.get(cacheKey);
    if(!request){
      if(pending.size>=32)throw Error('Catalogue busy');
      request=(kind==='upcoming'?comingSoon(type,id):catalogue(type,id)).then(value=>{
        if(cache.size>=100)cache.delete(cache.keys().next().value!);
        cache.set(cacheKey,{expires:now()+ttl,value});return value;
      }).finally(()=>pending.delete(cacheKey));
      pending.set(cacheKey,request);
    }
    return request;
  };
}
