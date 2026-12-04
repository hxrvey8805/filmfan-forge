import {describe,it,expect,vi} from 'vitest';
import {applePurchaseHandlers,type AppleNotification,type SandboxDeliveryDeps} from '../supabase/functions/_shared/apple-purchase-service';
import type {AppleTransactionPayload} from '../supabase/functions/_shared/apple-purchase-verification';
import {APPLE_BUNDLE_ID} from '../supabase/functions/_shared/storekit-catalog';
import {assertProductionPurchaseConfig, LIVE_PROJECT_REF} from '../tools/apple-production-service';
import {runProductionRecovery} from '../tools/apple-production-recovery';
import {startProductionPurchaseNode} from '../tools/apple-production-node';
const account='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const now=1800000000000;
function setup(){
  const transaction:AppleTransactionPayload={transactionId:'100',originalTransactionId:'100',bundleId:APPLE_BUNDLE_ID,
    productId:'app.cinegeek.mobile.pro.monthly',environment:'Production',appAccountToken:account,
    purchaseDate:now-1000,originalPurchaseDate:now-1000,signedDate:now,expiresDate:now+10000,
    quantity:1,type:'Auto-Renewable Subscription',inAppOwnershipType:'PURCHASED'};
  const notification:AppleNotification={notificationUUID:'00000000-0000-4000-8000-000000000003',notificationType:'DID_RENEW',
    version:'2.0',signedDate:now,data:{environment:'Production',bundleId:APPLE_BUNDLE_ID,signedTransactionInfo:'signed-transaction'}};
  const d={enabled:true as boolean,now:()=>now,
    verifier:{verifyAndDecodeTransaction:vi.fn(async()=>({...transaction})),verifyAndDecodeNotification:vi.fn(async()=>notification)},
    api:{getTransactionInfo:vi.fn(async()=>({signedTransactionInfo:'fresh-transaction'})),
      getAllSubscriptionStatuses:vi.fn(async()=>({environment:'Production',bundleId:APPLE_BUNDLE_ID,data:[{lastTransactions:[{
        originalTransactionId:'100',signedTransactionInfo:'latest-transaction',status:1}]}]}))},
    authenticate:vi.fn(async()=>account as string|null),canDeliver:vi.fn(async()=>true),
    deliver:vi.fn<SandboxDeliveryDeps['deliver']>(async()=>({acknowledged:true})),batch:vi.fn(async()=>[] as Array<{transaction_id:string;user_id:string}>),
  } satisfies SandboxDeliveryDeps;
  return {d,transaction,notification,handlers:applePurchaseHandlers(d,'Production')};
}
const request=(data:unknown={signedTransactionInfo:'client-transaction'},token=true)=>new Request('https://example.invalid/purchase',{
  method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer test-session'}:{})},body:JSON.stringify(data)});
const notice=()=>request({signedPayload:'signed-notification'},false);

it('requires the exact live project and explicit verification switch',()=>{
  expect(()=>startProductionPurchaseNode({})).toThrow('disabled');
  const c={enabled:true,projectRef:LIVE_PROJECT_REF,supabaseUrl:`https://${LIVE_PROJECT_REF}.supabase.co`,publicKey:'fixture',ledgerSecret:'a'.repeat(64),signingKey:'fixture',keyId:'fixture',issuerId:'fixture'};
  expect(()=>assertProductionPurchaseConfig(c)).not.toThrow();
  expect(()=>assertProductionPurchaseConfig({...c,enabled:false})).toThrow('disabled');
  expect(()=>assertProductionPurchaseConfig({...c,projectRef:'lpvyfqnxkhqmyviiqjim'})).toThrow('mismatch');
  expect(()=>assertProductionPurchaseConfig({...c,supabaseUrl:`${c.supabaseUrl}@other.invalid`})).toThrow('mismatch');
});
it('delivers only a fresh Production transaction to the authenticated account',async()=>{
  const {d,handlers}=setup();expect((await handlers.purchase(request())).status).toBe(200);
  expect(d.deliver).toHaveBeenCalledWith(account,expect.objectContaining({transaction:expect.objectContaining({environment:'Production',accountToken:account}),status:1}),undefined);
  expect(d.api.getTransactionInfo).toHaveBeenCalledWith('100');expect(d.api.getAllSubscriptionStatuses).toHaveBeenCalledWith('100');
});
it.each(['Sandbox','Xcode'])('rejects %s before any delivery',async environment=>{
  const {d,transaction,handlers}=setup();transaction.environment=environment;
  expect((await handlers.purchase(request())).status).toBe(503);expect(d.deliver).not.toHaveBeenCalled();
});
it('rejects unapproved packs even when cryptographically valid',async()=>{
  const {d,transaction,handlers}=setup();transaction.productId='app.cinegeek.mobile.test.questions5';transaction.type='Consumable';delete transaction.expiresDate;
  expect((await handlers.purchase(request())).status).toBe(503);expect(d.deliver).not.toHaveBeenCalled();
});
it('cannot deliver another account’s receipt',async()=>{
  const {d,transaction,handlers}=setup();transaction.appAccountToken=other;
  expect((await handlers.purchase(request())).status).toBe(409);expect(d.deliver).not.toHaveBeenCalled();
});
it('rejects a Sandbox renewal hidden behind a Production initial receipt',async()=>{
  const {d,handlers}=setup();d.api.getAllSubscriptionStatuses.mockResolvedValue({environment:'Sandbox',bundleId:APPLE_BUNDLE_ID,data:[]});
  expect((await handlers.purchase(request())).status).toBe(503);expect(d.deliver).not.toHaveBeenCalled();
});
it.each(['signature','api','database'])('fails without acknowledgement on %s error',async failure=>{
  const {d,handlers}=setup();
  if(failure==='signature')d.verifier.verifyAndDecodeTransaction.mockRejectedValue(Error('private detail'));
  if(failure==='api')d.api.getTransactionInfo.mockRejectedValue(Error('private detail'));
  if(failure==='database')d.deliver.mockRejectedValue(Error('private detail'));
  const response=await handlers.purchase(request());expect(response.status).toBe(503);
  expect(await response.json()).toEqual({error:'purchase_verification_pending'});
});
it('checks outer and inner notification environments',async()=>{
  const {d,notification,handlers,transaction}=setup();notification.data!.environment='Sandbox';
  expect((await handlers.notification(notice())).status).toBe(400);
  notification.data!.environment='Production';transaction.environment='Sandbox';
  expect((await handlers.notification(notice())).status).toBe(400);expect(d.deliver).not.toHaveBeenCalled();
});
it('rechecks current state for a delayed refund notification',async()=>{
  const {d,notification,handlers}=setup();notification.notificationType='REFUND';
  expect((await handlers.notification(notice())).status).toBe(200);
  expect(d.deliver.mock.calls[0][1].active).toBe(true); // fresh Apple status, never event-name granting
});
it('recovery saves successful work and resumes a partially failed batch',async()=>{
  const service={claimRecovery:vi.fn(async()=>({lease:'lease',cursor:'100'})),
    reconcileBatch:vi.fn(async()=>({cursor:'150',completed:2,complete:false,error:'retry'})),
    finishRecovery:vi.fn(async()=>true)};
  expect(await runProductionRecovery(service)).toEqual({state:'retry',completed:2});
  expect(service.reconcileBatch).toHaveBeenCalledWith('100',5);
  expect(service.finishRecovery).toHaveBeenCalledWith('lease','100','150',false,false);
});
it('recovery does not run when another worker owns the lease',async()=>{
  const service={claimRecovery:vi.fn(async()=>null),reconcileBatch:vi.fn(),finishRecovery:vi.fn()};
  expect(await runProductionRecovery(service)).toEqual({state:'busy',completed:0});expect(service.reconcileBatch).not.toHaveBeenCalled();
});
it('recovery retries an API failure without moving its cursor',async()=>{
  const service={claimRecovery:vi.fn(async()=>({lease:'lease',cursor:'100'})),reconcileBatch:vi.fn(async()=>{throw Error('offline');}),finishRecovery:vi.fn(async()=>true)};
  expect(await runProductionRecovery(service)).toEqual({state:'retry',completed:0});
  expect(service.finishRecovery).toHaveBeenCalledWith('lease','100','100',false,false);
});
it('requires explicit Restore, fresh Apple verification and a durable guest-transfer acknowledgement',async()=>{
 const {d,transaction}=setup();transaction.appAccountToken=other;
 const restoreGuest=vi.fn(async()=>({acknowledged:true,plan:'monthly'}));
 const h=applePurchaseHandlers({...d,owner:async()=>other,restoreGuest},'Production');
 expect((await h.purchase(request())).status).toBe(409);expect(restoreGuest).not.toHaveBeenCalled();
 expect((await h.purchase(request({signedTransactionInfo:'client-transaction',restore:true}))).status).toBe(200);
 expect(restoreGuest).toHaveBeenCalledWith(account,expect.objectContaining({transaction:expect.objectContaining({accountToken:other}),status:1}));
 expect(d.api.getAllSubscriptionStatuses).toHaveBeenCalled();expect(d.deliver).not.toHaveBeenCalled();
});
it('never passes invalid signatures or a client owner override into guest restoration',async()=>{
 const {d}=setup(),restoreGuest=vi.fn();const h=applePurchaseHandlers({...d,restoreGuest},'Production');
 expect((await h.purchase(request({signedTransactionInfo:'client-transaction',restore:true,owner:other}))).status).toBe(400);
 d.verifier.verifyAndDecodeTransaction.mockRejectedValue(Error('invalid signature'));
 expect((await h.purchase(request({signedTransactionInfo:'client-transaction',restore:true}))).status).toBe(503);
 expect(restoreGuest).not.toHaveBeenCalled();
});
it('does not acknowledge a failed guest restore',async()=>{
 const {d}=setup(),restoreGuest=vi.fn(async()=>({acknowledged:false}));const h=applePurchaseHandlers({...d,restoreGuest},'Production');
 expect((await h.purchase(request({signedTransactionInfo:'client-transaction',restore:true}))).status).toBe(503);
});
it('routes notifications and recovery to the restored owner, preserving the signed account token',async()=>{
 const {d}=setup();const h=applePurchaseHandlers({...d,owner:async()=>other},'Production');
 expect((await h.notification(notice())).status).toBe(200);
 expect(d.deliver).toHaveBeenLastCalledWith(other,expect.objectContaining({transaction:expect.objectContaining({accountToken:account})}),expect.any(String));
 d.batch.mockResolvedValue([{transaction_id:'100',user_id:other}]);await h.reconcileBatch('',5);
 expect(d.deliver).toHaveBeenLastCalledWith(other,expect.objectContaining({transaction:expect.objectContaining({accountToken:account})}),undefined);
});

it('returns sign-in guidance when Restore belongs to a registered account',async()=>{
 const {d}=setup();const h=applePurchaseHandlers({...d,restoreGuest:async()=>({acknowledged:false,error:'purchase_account_required'})},'Production');
 const response=await h.purchase(request({signedTransactionInfo:'client-transaction',restore:true}));
 expect(response.status).toBe(409);expect(await response.json()).toEqual({error:'purchase_account_required'});
 expect(d.deliver).not.toHaveBeenCalled();
});
