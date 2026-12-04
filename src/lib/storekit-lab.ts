import {storeProduct, type StoreTransaction} from '../../supabase/functions/_shared/storekit-catalog';

// A local simulation ledger, never imported by ProAccess/QuestionAllowance and
// never sent to Supabase. This is NOT authority to unlock paid app features.
export interface PurchaseSimulation {
  version:1; accountToken:string; transactions:Record<string,StoreTransaction>; spent:number;
}
export const emptySimulation=(accountToken:string):PurchaseSimulation=>({version:1,accountToken,transactions:{},spent:0});
const id=/^\d{1,30}$/;
export function checkLocalTransaction(t:StoreTransaction,accountToken:string) {
  const product=storeProduct(t.productId);
  if(t.environment!=='Xcode'||t.accountToken!==accountToken||!product||typeof t.id!=='string'||typeof t.originalId!=='string'||!id.test(t.id)||!id.test(t.originalId)
    ||!Number.isSafeInteger(t.purchasedAt)||!Number.isSafeInteger(t.signedAt)||t.purchasedAt<0||t.signedAt<t.purchasedAt
    ||(t.revokedAt!==null&&(!Number.isSafeInteger(t.revokedAt)||t.revokedAt<0))
    ||typeof t.upgraded!=='boolean'
    ||(product.kind==='subscription'&&(!Number.isSafeInteger(t.expiresAt)||t.expiresAt!<=t.purchasedAt))
    ||(product.kind==='consumable'&&t.expiresAt!==null)) throw Error('Test transaction could not be verified.');
}
export function applyLocalTransaction(state:PurchaseSimulation,t:StoreTransaction):PurchaseSimulation {
  checkLocalTransaction(t,state.accountToken);
  const prior=state.transactions[t.id];
  if(prior&&(prior.productId!==t.productId||prior.originalId!==t.originalId||prior.purchasedAt!==t.purchasedAt))
    throw Error('Transaction identity changed.');
  // A stale delivery cannot undo a refund or resurrect an older state.
  if(prior&&(prior.signedAt>t.signedAt||prior.revokedAt!==null&&t.revokedAt===null))return state;
  if(prior&&prior.signedAt===t.signedAt) {
    if(prior.expiresAt!==t.expiresAt||prior.revokedAt!==t.revokedAt||prior.upgraded!==t.upgraded)
      throw Error('Conflicting transaction update.');
    return state;
  }
  return {...state,transactions:{...state.transactions,[t.id]:t}};
}
export function simulationBalance(state:PurchaseSimulation,now=Date.now()) {
  const latest=new Map<string,StoreTransaction>();let purchased=0;
  for(const t of Object.values(state.transactions)) {
    const product=storeProduct(t.productId)!;
    if(product.kind==='consumable') {if(t.revokedAt===null)purchased+=product.questions;continue;}
    const old=latest.get(t.originalId);
    if(!old||t.purchasedAt>old.purchasedAt||t.purchasedAt===old.purchasedAt&&t.signedAt>old.signedAt)latest.set(t.originalId,t);
  }
  const active=[...latest.values()].filter(t=>t.revokedAt===null&&!t.upgraded&&t.purchasedAt<=now&&t.expiresAt!>now)
    .sort((a,b)=>b.purchasedAt-a.purchasedAt);
  const plan=active[0]?storeProduct(active[0].productId)!.plan:'free';
  return {plan,included:plan==='free'?0:15,purchased:Math.max(0,purchased-state.spent),
    debt:Math.max(0,state.spent-purchased),expiresAt:active[0]?.expiresAt??null};
}
export function spendSimulatedPackQuestion(state:PurchaseSimulation):PurchaseSimulation {
  if(simulationBalance(state).purchased<1)throw Error('No test pack questions remaining.');
  return {...state,spent:state.spent+1};
}

// Save before finish. Retrying after a save or finish failure is idempotent.
// Check identity after awaits too: an account switch must never finish someone
// else's transaction or overwrite the new account's screen.
export async function deliverLocalTransaction(t:StoreTransaction,deps:{
  account:()=>string; load:()=>PurchaseSimulation; save:(s:PurchaseSimulation)=>void;
  finish:(id:string,accountToken:string)=>Promise<void>;
}) {
  const account=deps.account();checkLocalTransaction(t,account);
  const state=deps.load();if(state.accountToken!==account)throw Error('Test account changed.');
  deps.save(applyLocalTransaction(state,t));
  if(deps.account()!==account)throw Error('Test account changed.');
  await deps.finish(t.id,account);
  if(deps.account()!==account)throw Error('Test account changed.');
}
