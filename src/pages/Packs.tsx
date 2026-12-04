import {useEffect,useState} from 'react';
import {ArrowUpRight,Package,Plus} from 'lucide-react';
import PackOpeningModal from '@/components/PackOpeningModal';
import {supabase} from '@/integrations/supabase/client';
import type {Tables} from '@/integrations/supabase/types';
import {Button} from '@/components/ui/button';
import {CollectibleCard} from '@/components/CollectibleCard';
import {COLLECTION_LIMIT} from '../../supabase/functions/_shared/pack-catalogue';
type CollectionCard=Tables<'user_collection'>&{card_rarity?:unknown};
export default function Packs({onStore}:{onStore:()=>void;onBalance?:(xp:number)=>void}){
  const [packs,setPacks]=useState<Tables<'user_packs'>[]>([]),[cards,setCards]=useState<CollectionCard[]>([]);
  const [shelf,setShelf]=useState('actor'),[pack,setPack]=useState(''),[attempt,setAttempt]=useState(0);
  const [status,setStatus]=useState('loading');
  useEffect(()=>{let active=true;setStatus('loading');(async()=>{try{
    const {data:{user}}=await supabase.auth.getUser();if(!user)throw new Error();
    const [inventory,collection]=await Promise.all([supabase.from('user_packs').select('*').eq('user_id',user.id).eq('is_opened',false).order('earned_at',{ascending:true}),supabase.from('user_collection').select('*').eq('user_id',user.id).order('collected_at',{ascending:false})]);
    if(inventory.error||collection.error)throw new Error();if(active){setPacks(inventory.data??[]);setCards(collection.data??[]);setStatus('ready');}
  }catch{if(active)setStatus('error');}})();return()=>{active=false;};},[attempt]);
  const close=()=>{setPack('');setAttempt(n=>n+1);};
  const collection=cards.filter(c=>c.person_type===shelf);
  return <div className="collection-page"><header className="play-subhead collection-heading"><h1>Your collection</h1><button className="collection-store-link" onClick={onStore}>XP store <ArrowUpRight size={18} aria-hidden="true"/></button></header>
    {status==='loading'?<p role="status">Loading your collection…</p>:status==='error'?<div role="alert">Couldn’t load your cards. <Button onClick={()=>setAttempt(n=>n+1)}>Try again</Button></div>:<>
      {!!packs.length&&<section className="collection-packs" aria-label="Unopened packs">{['actor','director'].map(type=>{const group=packs.filter(p=>p.pack_type===type);return group.length?<div key={type} className="play-panel pack-item collection-pack"><Package aria-hidden="true"/><strong>{group.length} {type} {group.length===1?'pack':'packs'}</strong><button className="play-action" aria-label={`Open ${type} pack`} onClick={()=>setPack(group[0].id)}>Open</button></div>:null;})}</section>}
      <section aria-label="Collected cards"><div className="play-segments" role="group" aria-label="Card shelf">{['actor','director'].map(type=><button key={type} aria-pressed={shelf===type} onClick={()=>setShelf(type)}>{type==='actor'?'Actors':'Directors'} · {cards.filter(c=>c.person_type===type).length}/{COLLECTION_LIMIT}</button>)}</div>
      <div className="collection-grid">{collection.map(c=><CollectibleCard key={c.id} name={c.person_name} photo={c.profile_path} type={c.person_type}/>)}
        {Array.from({length:Math.max(0,COLLECTION_LIMIT-collection.length)},(_,i)=><div className="collection-slot" key={'empty-'+i} aria-label="Empty collection spot"><Plus size={16}/><span>Your next pick</span></div>)}
      </div></section>
    </>}
    {!!pack&&<PackOpeningModal isOpen packId={pack} onClose={close}/>}</div>;
}
