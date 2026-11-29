export type FocusTitle = { mediaType:'movie'|'tv'; titleId:number; season:number; episode:number };
export function focusTitle(value:unknown):FocusTitle|null {
  if(!value || typeof value!=='object')return null;
  const v=value as FocusTitle;
  if(!['movie','tv'].includes(v.mediaType) || !Number.isSafeInteger(v.titleId) || v.titleId<=0)return null;
  if(v.mediaType==='movie')return {mediaType:'movie',titleId:v.titleId,season:0,episode:0};
  return Number.isSafeInteger(v.season)&&v.season>=0&&Number.isSafeInteger(v.episode)&&v.episode>0
    ? {mediaType:'tv',titleId:v.titleId,season:v.season,episode:v.episode}:null;
}
export function officialRuntime(data:unknown):number|null {
  const value=data && typeof data==='object' ? (data as {runtime:unknown}).runtime:null;
  return Number.isSafeInteger(value)&&Number(value)>0&&Number(value)<=1440 ? Number(value):null;
}
export function runtimePath(title:FocusTitle) {
  return title.mediaType==='movie'?`movie/${title.titleId}`:`tv/${title.titleId}/season/${title.season}/episode/${title.episode}`;
}
