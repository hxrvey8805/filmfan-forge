import {CARD_REPLACEMENT_PRICE} from '@/lib/pack-decision';
import {redeemXp} from "@/lib/xp-redemption";
import {useState} from 'react';
import {useProAccess} from '@/hooks/use-pro-access';
import {Button} from '@/components/ui/button';
import {toast} from 'sonner';
import {RandomSkinShop} from '@/components/RandomSkinShop';
import {PackOdds} from '@/components/PackOdds';
import {ArrowUpRight,ChevronRight,Clapperboard,Star,Zap} from 'lucide-react';
import {CineGeekFrames} from '@/components/GlassesWithLenses';
import '@/components/collectibles.css';
import '@/components/xp-store.css';
const Store=({onBalance}:{onBalance?:(n:number)=>void})=>{
  const access=useProAccess();const [busy,setBusy]=useState(false);
  async function redeem(type:string){
    if(busy||!access)return;setBusy(true);
    const item=`pack:${type}`;
    try{await redeemXp(access.userId,item);onBalance?.(access.xp-150);toast.success('Pack added to Your collection');
    }catch(e){toast.error(e instanceof Error?e.message:'Could not confirm the pack. Retry to check the same purchase.');}
    finally{setBusy(false);}
  }
  return <div className="xp-store">
    <header className="xp-store-heading"><h1>XP store</h1><a href="/dashboard?tab=play&view=packs">Your collection <ArrowUpRight size={18} aria-hidden="true"/></a></header>
    <div className="xp-store-packs">{(['actor','director'] as const).map(type=>{
      const Icon=type==='actor'?Star:Clapperboard;
      return <section className="xp-pack-card" key={type}>
        <div className="xp-pack-art" data-pack={type} aria-hidden="true">
          <div className="xp-pack-sleeve"><Icon size={16}/><CineGeekFrames className="xp-pack-mark"/><span>cine<span>geek</span>.</span></div>
        </div>
        <h2>{type==='actor'?'Actor pack':'Director pack'}</h2>
        <p>One random {type}</p>
        <Button className="xp-pack-action" aria-label={`Get ${type} pack for 150 XP`} disabled={busy||!access||access.xp<150} onClick={()=>void redeem(type)}><Zap size={16} aria-hidden="true"/>150 XP</Button>
      </section>;
    })}</div>
    <RandomSkinShop onBalance={onBalance}/>
    <a className="xp-store-wardrobe" href="/dashboard?tab=profile&view=wardrobe">Your wardrobe <ChevronRight size={18} aria-hidden="true"/></a>
    <div className="xp-store-details">
      <PackOdds><p>Collect six actors and six directors. Replace a card on a full shelf for {CARD_REPLACEMENT_PRICE} XP when you keep a new one. Cards can’t be removed or sold. You can skip a card, including duplicates.</p></PackOdds>
      <details className="xp-store-about"><summary>About XP</summary><p>Earn XP in the arcade and by completing Focus sessions. XP cannot be bought or exchanged for cash.</p></details>
    </div>
  </div>;
};export default Store;
