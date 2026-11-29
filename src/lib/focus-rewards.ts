import {supabase} from '@/integrations/supabase/client';
import {tierRpc} from './tier-rpc';
export type FocusTarget={mediaType:'movie'|'tv';titleId:number;season:number;episode:number};
export type FocusRewardSession={id:string;runtime_minutes:number|null;eligible:boolean;status:'active'|'completed'|'early'|'cancelled';awarded:number};
export function readFocusSession(value:unknown):FocusRewardSession {
  const v=value as FocusRewardSession;
  if(!v||typeof v.id!=='string'||typeof v.eligible!=='boolean'||!['active','completed','early','cancelled'].includes(v.status)||
    !(v.runtime_minutes===null||Number.isInteger(v.runtime_minutes)&&v.runtime_minutes>0&&v.runtime_minutes<=1440)||
    !Number.isInteger(v.awarded)||v.awarded<0||(v.awarded>0&&(v.status!=='completed'||v.awarded!==v.runtime_minutes)))throw Error('Couldn’t confirm your Focus session. Please try again.');
  return v;
}
export async function startFocusReward(target:FocusTarget,id:string) {
  const {data,error}=await supabase.functions.invoke('focus-session',{body:{...target,session:id,action:'start'}});
  if(error)throw Error('Couldn’t start Focus. Check your connection and try again.');
  const session=readFocusSession(data);
  if(session.id!==id||session.status!=='active')throw Error('This Focus session has ended. Start a new session.');
  return session;
}
export async function endFocusReward(id:string,cancel=false) {
  const {data,error}=await tierRpc('end_cinegeek_focus',{p_session:id,p_cancel:cancel});
  if(error)throw Error('Couldn’t save your Focus result. Reconnect and tap Retry.');
  const result=readFocusSession(data);
  if(result.id!==id)throw Error('Couldn’t confirm the Focus result.');
  return result;
}
