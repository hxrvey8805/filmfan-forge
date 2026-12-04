import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {X509Certificate} from 'node:crypto';
import {APPLE_BUNDLE_ID, type StoreTransaction} from '../supabase/functions/_shared/storekit-catalog';
import {verifySandboxPurchase,type AppleTransactionPayload} from '../supabase/functions/_shared/apple-purchase-verification';
import {emptySimulation,applyLocalTransaction,simulationBalance,spendSimulatedPackQuestion,deliverLocalTransaction} from '../src/lib/storekit-lab';
import {appleSandboxVerifier,createSandboxPurchaseVerifier} from '../tools/apple-sandbox-verifier';

const account='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const now=1800000000000;
const monthly='app.cinegeek.mobile.pro.monthly',annual='app.cinegeek.mobile.pro.annual',pack='app.cinegeek.mobile.test.questions5';
function transaction(overrides:Partial<StoreTransaction>={}):StoreTransaction {return {id:'100',originalId:'100',productId:monthly,
  accountToken:account,environment:'Xcode',purchasedAt:now-1000,signedAt:now,expiresAt:now+100000,revokedAt:null,upgraded:false,...overrides};}
function payload(overrides:Partial<AppleTransactionPayload>={}):AppleTransactionPayload {return {transactionId:'100',originalTransactionId:'100',productId:monthly,
  bundleId:APPLE_BUNDLE_ID,environment:'Sandbox',appAccountToken:account,type:'Auto-Renewable Subscription',quantity:1,
  inAppOwnershipType:'PURCHASED',purchaseDate:now-1000,originalPurchaseDate:now-1000,signedDate:now,expiresDate:now+100000,...overrides};}
function deps(submitted=payload(),fresh=submitted,latest=fresh,status=1) {
  const verifier={verifyAndDecodeTransaction:vi.fn(async(jws:string)=>{
    const p={'client-jws-value':submitted,'fresh-jws-value':fresh,'latest-jws-value':latest}[jws];
    if(!p)throw Error('Invalid signature');return p;
  })};
  const api={getTransactionInfo:vi.fn(async()=>({signedTransactionInfo:'fresh-jws-value'})),
    getAllSubscriptionStatuses:vi.fn(async()=>({environment:'Sandbox',bundleId:APPLE_BUNDLE_ID,data:[{lastTransactions:[{
      originalTransactionId:'100',signedTransactionInfo:'latest-jws-value',status}]}]}))};
  return {verifier,api,now:()=>now};
}

describe('local purchase delivery and balances (no live entitlements)',()=>{
  it('gives Free zero included questions and both Pro plans 15',()=>{
    expect(simulationBalance(emptySimulation(account),now)).toMatchObject({plan:'free',included:0});
    for(const productId of [monthly,annual] as const)expect(simulationBalance(applyLocalTransaction(emptySimulation(account),transaction({productId})),now).included).toBe(15);
  });
  it('lets Free buy sample packs but never grants Pro or XP',()=>{
    const t=transaction({productId:pack,expiresAt:null});let state=applyLocalTransaction(emptySimulation(account),t);
    state=applyLocalTransaction(state,t);
    // Native dictionary serialization order is not stable across deliveries.
    state=applyLocalTransaction(state,Object.fromEntries(Object.entries(t).reverse()) as unknown as StoreTransaction);
    expect(simulationBalance(state,now)).toMatchObject({plan:'free',included:0,purchased:5});
    expect(state).not.toHaveProperty('xp');
  });
  it('keeps distinct pack purchases and does not reset them at a subscription expiry',()=>{
    let state=applyLocalTransaction(emptySimulation(account),transaction());
    for(const id of ['101','102'])state=applyLocalTransaction(state,transaction({id,originalId:id,productId:pack,expiresAt:null}));
    expect(simulationBalance(state,now+100001)).toMatchObject({plan:'free',purchased:10});
  });
  it('accounts for spent refunds instead of repeatedly minting credits',()=>{
    const t=transaction({productId:pack,expiresAt:null});let state=applyLocalTransaction(emptySimulation(account),t);
    state=spendSimulatedPackQuestion(spendSimulatedPackQuestion(state));
    const refund={...t,signedAt:now+1,revokedAt:now+1};state=applyLocalTransaction(state,refund);
    expect(simulationBalance(state,now)).toMatchObject({purchased:0,debt:2});
    state=applyLocalTransaction(state,t);expect(simulationBalance(state,now).purchased).toBe(0);
    state=applyLocalTransaction(state,{...t,id:'101',originalId:'101'});
    expect(simulationBalance(state,now)).toMatchObject({purchased:3,debt:0});
  });
  it('does not resurrect an old subscription after a new renewal is refunded',()=>{
    let state=applyLocalTransaction(emptySimulation(account),transaction());
    state=applyLocalTransaction(state,transaction({id:'101',purchasedAt:now,signedAt:now+1,revokedAt:now+1}));
    expect(simulationBalance(state,now+2).plan).toBe('free');
  });
  it.each([{accountToken:other},{environment:'Sandbox'},{id:42},{productId:'unknown'},
    {signedAt:NaN},{expiresAt:null},{purchasedAt:-1},{upgraded:'false'}])('rejects invalid local metadata %j',value=>{
    expect(()=>applyLocalTransaction(emptySimulation(account),transaction(value as Partial<StoreTransaction>))).toThrow();
  });
  it('saves before finishing, and an acknowledgement retry cannot add a second pack',async()=>{
    let state=emptySimulation(account);const order:string[]=[];let fail=true;
    const d={account:()=>account,load:()=>state,save:(next:typeof state)=>{order.push('save');state=next;},
      finish:vi.fn(async()=>{order.push('finish');if(fail)throw Error('offline');})};
    const t=transaction({productId:pack,expiresAt:null});await expect(deliverLocalTransaction(t,d)).rejects.toThrow('offline');
    fail=false;await deliverLocalTransaction(t,d);expect(order).toEqual(['save','finish','save','finish']);
    expect(simulationBalance(state,now).purchased).toBe(5);
  });
  it('leaves the transaction unfinished if durable delivery fails',async()=>{
    const finish=vi.fn();await expect(deliverLocalTransaction(transaction(),{account:()=>account,load:()=>emptySimulation(account),
      save:()=>{throw Error('storage full');},finish})).rejects.toThrow();expect(finish).not.toHaveBeenCalled();
  });
  it('does not acknowledge under a changed account',async()=>{
    let current=account;const finish=vi.fn();await expect(deliverLocalTransaction(transaction(),{account:()=>current,
      load:()=>emptySimulation(account),save:()=>{current=other;},finish})).rejects.toThrow('account changed');expect(finish).not.toHaveBeenCalled();
  });
});

describe('Apple server reconciliation preparation',()=>{
  it('checks the client signature, fetches fresh Apple state, then checks latest renewal',async()=>{
    const d=deps();const result=await verifySandboxPurchase('client-jws-value',account,d);
    expect(result).toMatchObject({active:true,transaction:{environment:'Sandbox',accountToken:account}});
    expect(d.verifier.verifyAndDecodeTransaction.mock.calls.map(c=>c[0])).toEqual(['client-jws-value','fresh-jws-value','latest-jws-value']);
    expect(d.api.getTransactionInfo).toHaveBeenCalledWith('100');
  });
  it.each([{environment:'Production'},{environment:'Xcode'},{bundleId:'another.app'},{appAccountToken:other},
    {appAccountToken:undefined},{inAppOwnershipType:'FAMILY_SHARED'},{quantity:10},{productId:'free.pro'},
    {type:'Consumable'},{transactionId:undefined},{expiresDate:undefined},{signedDate:now+120000}])('rejects %j before a server request',async patch=>{
    const d=deps(payload(patch));await expect(verifySandboxPurchase('client-jws-value',account,d)).rejects.toThrow();
    expect(d.api.getTransactionInfo).not.toHaveBeenCalled();
  });
  it('uses a refund from fresh data rather than the old unrevoked client receipt',async()=>{
    const old=payload({productId:pack,type:'Consumable',expiresDate:undefined});
    const d=deps(old,{...old,revocationDate:now});
    expect(await verifySandboxPurchase('client-jws-value',account,d)).toMatchObject({active:false,transaction:{revokedAt:now}});
    expect(d.api.getAllSubscriptionStatuses).not.toHaveBeenCalled();
  });
  it('uses the current plan on a verified subscription change',async()=>{
    const d=deps(payload(),payload(),payload({transactionId:'101',productId:annual,purchaseDate:now}));
    expect(await verifySandboxPurchase('client-jws-value',account,d)).toMatchObject({active:true,transaction:{id:'101',productId:annual}});
  });
  it.each([2,3,4,5])('does not grant access for subscription status %i',async status=>{
    expect((await verifySandboxPurchase('client-jws-value',account,deps(payload(),payload(),payload(),status))).active).toBe(false);
  });
  it.each([{revocationDate:now},{isUpgraded:true},{expiresDate:now-1}])('removes access for %j',async patch=>{
    expect((await verifySandboxPurchase('client-jws-value',account,deps(payload(patch)))).active).toBe(false);
  });
  it('does not grant access when Apple is unavailable',async()=>{
    const d=deps();d.api.getTransactionInfo.mockRejectedValue(Error('network'));
    await expect(verifySandboxPurchase('client-jws-value',account,d)).rejects.toThrow('network');
  });
  it('rejects a mismatched fresh receipt or renewed account',async()=>{
    for(const d of [deps(payload(),payload({transactionId:'999'})),deps(payload(),payload(),payload({appAccountToken:other}))])
      await expect(verifySandboxPurchase('client-jws-value',account,d)).rejects.toThrow();
  });
  it('will not initialize without server-only Apple credentials',()=>{
    expect(()=>createSandboxPurchaseVerifier({signingKey:'',keyId:'',issuerId:''})).toThrow('not configured');
  });
  it('uses Apple roots and the official library to reject an unsigned/forged receipt',async()=>{
    for(const name of ['AppleRootCA-G2.cer','AppleRootCA-G3.cer']){
      const cert=new X509Certificate(readFileSync(new URL(`../tools/apple-pki/${name}`,import.meta.url)));
      expect(cert.ca).toBe(true);expect(cert.verify(cert.publicKey)).toBe(true);expect(cert.subject).toContain('Apple');
    }
    const forged=[{alg:'none'},payload(),''].map((value,i)=>i===2?'':Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
    await expect(appleSandboxVerifier().verifyAndDecodeTransaction(forged)).rejects.toThrow();
  });
});
