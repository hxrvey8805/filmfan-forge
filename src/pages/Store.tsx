import {CARD_REPLACEMENT_PRICE} from '@/lib/pack-decision';
import {redeemXp} from "@/lib/xp-redemption";
import {useState} from 'react';
import {useProAccess} from '@/hooks/use-pro-access';
import {Button} from '@/components/ui/button';
import {toast} from 'sonner';
import {RandomSkinShop} from '@/components/RandomSkinShop';
import {PackOdds} from '@/components/PackOdds';
import '@/components/collectibles.css';
const Store=({onBalance}:{onBalance?:(n:number)=>void})=>{
  const access=useProAccess();const [busy,setBusy]=useState(false);
  async function redeem(type:string){
    if(busy||!access)return;setBusy(true);
    const item=`pack:${type}`;
    try{await redeemXp(access.userId,item);onBalance?.(access.xp-150);toast.success('Pack added to Your collection');
    }catch(e){toast.error(e instanceof Error?e.message:'Could not confirm the pack. Retry to check the same purchase.');}
    finally{setBusy(false);}
  }
  return <div className="max-w-2xl mx-auto space-y-6"><header><p className="eyebrow">Earn it. Collect it.</p><h1 className="screen-heading">XP store</h1><p className="text-primary mt-3">{access?.xp.toLocaleString()??'—'} XP available</p></header>
    <p className="text-sm text-muted-foreground">Build your dream cast. Collect six actors and six directors.</p>
    <div className="grid min-[360px]:grid-cols-2 gap-3">{['actor','director'].map(type=><section className="destination-card flex flex-col" key={type}><h2 className="text-lg font-semibold capitalize">{type} pack</h2><p className="text-2xl font-bold my-4">150 XP</p><p className="text-sm leading-relaxed text-muted-foreground mb-4 flex-1">One random collectible.</p><Button className="w-full" disabled={busy||!access||access.xp<150} onClick={()=>void redeem(type)}>Get pack</Button></section>)}</div>
    <p className="text-sm leading-relaxed text-muted-foreground">Full shelf? Replace a card for {CARD_REPLACEMENT_PRICE} XP when you keep a new one. Cards can’t be removed or sold. You can skip duplicates.</p>
    <PackOdds/>
    <RandomSkinShop onBalance={onBalance}/>
    <a className="block destination-card text-primary" href="/dashboard?tab=profile&view=wardrobe">Dress your Geek →</a>
    <p className="text-sm text-muted-foreground">Earn XP in the arcade and by completing Focus sessions. XP cannot be bought or exchanged for cash.</p>
  </div>;
};export default Store;
