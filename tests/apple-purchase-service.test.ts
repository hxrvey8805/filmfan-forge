import {describe,it,expect,vi} from 'vitest';
import {sandboxPurchaseHandlers,type AppleNotification,type SandboxDeliveryDeps} from '../supabase/functions/_shared/apple-purchase-service';
import type {AppleTransactionPayload} from '../supabase/functions/_shared/apple-purchase-verification';
import {APPLE_BUNDLE_ID} from '../supabase/functions/_shared/storekit-catalog';
import {assertIsolatedSandbox,createIsolatedSandboxService} from '../tools/apple-sandbox-service';
const account='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const now=1800000000000;
function setup(){
  const transaction:AppleTransactionPayload={transactionId:'100',originalTransactionId:'100',bundleId:APPLE_BUNDLE_ID,
    productId:'app.cinegeek.mobile.pro.monthly',environment:'Sandbox',appAccountToken:account,
    purchaseDate:now-1000,originalPurchaseDate:now-1000,signedDate:now,expiresDate:now+10000,
    quantity:1,type:'Auto-Renewable Subscription',inAppOwnershipType:'PURCHASED'};
  const notification:AppleNotification={notificationUUID:'00000000-0000-4000-8000-000000000003',notificationType:'DID_RENEW',
    version:'2.0',signedDate:now,data:{environment:'Sandbox',bundleId:APPLE_BUNDLE_ID,signedTransactionInfo:'signed-transaction'}};
  const d={enabled:true as boolean,now:()=>now,
    verifier:{verifyAndDecodeTransaction:vi.fn(async()=>({...transaction})),verifyAndDecodeNotification:vi.fn(async()=>notification)},
    api:{getTransactionInfo:vi.fn(async()=>({signedTransactionInfo:'fresh-transaction'})),
      getAllSubscriptionStatuses:vi.fn(async()=>({environment:'Sandbox',bundleId:APPLE_BUNDLE_ID,data:[{lastTransactions:[{
        originalTransactionId:'100',signedTransactionInfo:'latest-transaction',status:1}]}]}))},
    authenticate:vi.fn(async()=>account as string|null),canDeliver:vi.fn(async()=>true),
    deliver:vi.fn<SandboxDeliveryDeps['deliver']>(async()=>({acknowledged:true})),batch:vi.fn(async()=>[] as Array<{transaction_id:string;user_id:string}>),
  } satisfies SandboxDeliveryDeps;
  return {d,transaction,notification,handlers:sandboxPurchaseHandlers(d)};
}
const request=(data:unknown={signedTransactionInfo:'client-transaction'},token=true)=>new Request('https://example.invalid/purchase',{
  method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer test-session'}:{})},body:JSON.stringify(data)});
const notice=()=>request({signedPayload:'signed-notification'},false);

describe('isolated receipt HTTP boundary, using offline Apple doubles',()=>{
  it('requires the explicit test backend and rejects the live CineGeek project',()=>{
    const projectRef='aaaaaaaaaaaaaaaaaaaa';expect(()=>assertIsolatedSandbox({projectRef,supabaseUrl:`https://${projectRef}.supabase.co`})).not.toThrow();
    for(const config of [{projectRef:'pginaazhujdtcjonxjrh',supabaseUrl:'https://pginaazhujdtcjonxjrh.supabase.co'},
      {projectRef,supabaseUrl:'https://pginaazhujdtcjonxjrh.supabase.co'},{projectRef,supabaseUrl:'http://localhost:54321'},
      {projectRef,supabaseUrl:`https://${projectRef}.supabase.co@attacker.invalid`}])expect(()=>assertIsolatedSandbox(config)).toThrow('separate');
    expect(()=>createIsolatedSandboxService({projectRef,supabaseUrl:`https://${projectRef}.supabase.co`,enabled:false,serviceKey:'',signingKey:'',keyId:'',issuerId:''})).toThrow('disabled');
  });
  it('returns disabled before authentication, verification or writes',async()=>{
    const {d}=setup();d.enabled=false;const h=sandboxPurchaseHandlers(d);
    expect((await h.purchase(request())).status).toBe(503);expect((await h.notification(notice())).status).toBe(503);
    await expect(h.reconcileBatch()).rejects.toThrow('disabled');expect(d.authenticate).not.toHaveBeenCalled();expect(d.deliver).not.toHaveBeenCalled();
  });
  it('binds the verified receipt to the authenticated account and acknowledges only after durable delivery',async()=>{
    const {d,handlers}=setup();let release!:()=>void;const stored=new Promise<void>(resolve=>release=resolve);
    d.deliver.mockImplementation(async()=>{await stored;return {acknowledged:true};});let done=false;
    const response=handlers.purchase(request()).then(r=>{done=true;return r;});
    await vi.waitFor(()=>expect(d.deliver).toHaveBeenCalled());expect(done).toBe(false);release();expect((await response).status).toBe(200);
    expect(d.deliver.mock.calls[0][0]).toBe(account);expect(d.deliver.mock.calls[0][1]).toMatchObject({transaction:{accountToken:account},verifiedAt:now});
  });
  it('rejects unsigned sessions and un-enrolled accounts before Apple calls',async()=>{
    const {d,handlers}=setup();expect((await handlers.purchase(request(undefined,false))).status).toBe(401);
    d.authenticate.mockResolvedValue(null);expect((await handlers.purchase(request())).status).toBe(401);
    d.authenticate.mockResolvedValue(account);d.canDeliver.mockResolvedValue(false);expect((await handlers.purchase(request())).status).toBe(403);
    expect(d.api.getTransactionInfo).not.toHaveBeenCalled();expect(d.deliver).not.toHaveBeenCalled();
  });
  it('cannot spoof the user, plan, price or credit count in JSON',async()=>{
    const {d,handlers}=setup();
    for(const extra of [{account:other},{plan:'annual'},{questions:1000},{price:0}])expect((await handlers.purchase(request({signedTransactionInfo:'signed-transaction',...extra}))).status).toBe(400);
    expect(d.deliver).not.toHaveBeenCalled();
  });
  it('does not grant a receipt belonging to another account',async()=>{
    const {d,transaction,handlers}=setup();transaction.appAccountToken=other;
    expect((await handlers.purchase(request())).status).toBe(409);expect(d.deliver).not.toHaveBeenCalled();
  });
  it('bounds streamed request size even without Content-Length',async()=>{
    const {handlers,d}=setup();const r=request({signedTransactionInfo:'a'.repeat(31000)});
    expect((await handlers.purchase(r)).status).toBe(413);expect(d.deliver).not.toHaveBeenCalled();
  });
  it('rejects malformed JSON and non-POST methods',async()=>{
    const {handlers}=setup();const r=request();expect((await handlers.purchase(new Request(r.url))).status).toBe(405);
    expect((await handlers.purchase(new Request(r.url,{method:'POST',headers:r.headers,body:'{'}))).status).toBe(400);
  });
  it.each(['signature','Apple API','database'])('does not acknowledge or expose secrets on %s failure',async stage=>{
    const {d,handlers}=setup();const failure=Error('private-key bearer signed-jws');
    if(stage==='signature')d.verifier.verifyAndDecodeTransaction.mockRejectedValue(failure);
    else if(stage==='Apple API')d.api.getTransactionInfo.mockRejectedValue(failure);else d.deliver.mockRejectedValue(failure);
    const response=await handlers.purchase(request());expect(response.status).toBe(503);
    expect(await response.json()).toEqual({error:'purchase_verification_pending'});
  });
  it('does not acknowledge an empty database response',async()=>{
    const {d,handlers}=setup();d.deliver.mockResolvedValue(null);
    expect((await handlers.purchase(request())).status).toBe(503);
  });
  it('does not persist a verification that finishes after the request was cancelled',async()=>{
    const {d,handlers}=setup();const controller=new AbortController();
    d.api.getTransactionInfo.mockImplementation(async()=>{controller.abort();return {signedTransactionInfo:'fresh-transaction'};});
    const response=await handlers.purchase(new Request(request(),{signal:controller.signal}));
    expect(response.status).toBe(503);expect(d.deliver).not.toHaveBeenCalled();
  });
});

describe('signed notifications and missed-event reconciliation',()=>{
  it('verifies both signatures and re-fetches current state before acknowledging a notification',async()=>{
    const {handlers,d,notification}=setup();expect((await handlers.notification(notice())).status).toBe(200);
    expect(d.verifier.verifyAndDecodeNotification).toHaveBeenCalledWith('signed-notification');
    expect(d.api.getTransactionInfo).toHaveBeenCalledWith('100');expect(d.deliver.mock.calls[0][2]).toBe(notification.notificationUUID);
  });
  it.each(['REFUND','REFUND_REVERSED','DID_CHANGE_RENEWAL_STATUS','EXPIRED'])('uses current Apple state, never the %s event name as a grant instruction',async type=>{
    const {notification,handlers,d}=setup();notification.notificationType=type;
    await handlers.notification(notice());expect(d.deliver.mock.calls[0][1]).toMatchObject({active:true,status:1});
  });
  it('does not trust an outer signature without a valid inner receipt',async()=>{
    const {handlers,d}=setup();d.verifier.verifyAndDecodeTransaction.mockRejectedValue(Error('bad inner signature'));
    expect((await handlers.notification(notice())).status).toBe(503);expect(d.deliver).not.toHaveBeenCalled();
  });
  it.each(['environment','bundle','version','future date'])('rejects a notification with wrong %s',async field=>{
    const {notification,handlers,d}=setup();
    if(field==='environment')notification.data!.environment='Production';if(field==='bundle')notification.data!.bundleId='wrong';
    if(field==='version')notification.version='1';if(field==='future date')notification.signedDate=now+120000;
    expect((await handlers.notification(notice())).status).toBe(400);expect(d.deliver).not.toHaveBeenCalled();
  });
  it('acknowledges a verified TEST without granting any benefits',async()=>{
    const {handlers,d,notification}=setup();notification.notificationType='TEST';delete notification.data!.signedTransactionInfo;
    expect(await (await handlers.notification(notice())).json()).toEqual({acknowledged:true,test:true});expect(d.deliver).not.toHaveBeenCalled();
  });
  it('does not recreate deleted accounts or grant un-enrolled users benefits',async()=>{
    const {handlers,d}=setup();d.canDeliver.mockResolvedValue(false);
    expect(await (await handlers.notification(notice())).json()).toMatchObject({acknowledged:true,ignored:'account_not_enrolled'});
    expect(d.api.getTransactionInfo).not.toHaveBeenCalled();expect(d.deliver).not.toHaveBeenCalled();
  });
  it('the reconciliation cursor advances only after durable acknowledgement',async()=>{
    const {handlers,d}=setup();d.batch.mockResolvedValue([{transaction_id:'100',user_id:account},{transaction_id:'101',user_id:account}]);
    d.deliver.mockResolvedValueOnce({acknowledged:true}).mockRejectedValueOnce(Error('database unavailable'));
    expect(await handlers.reconcileBatch('',10)).toEqual({cursor:'100',completed:1,complete:false,error:'reconciliation_pending'});
  });
  it('never turns an Apple outage into an expired subscription or lost pack',async()=>{
    const {handlers,d}=setup();d.batch.mockResolvedValue([{transaction_id:'100',user_id:account}]);d.api.getTransactionInfo.mockRejectedValue(Error('offline'));
    expect(await handlers.reconcileBatch()).toMatchObject({completed:0,complete:false});expect(d.deliver).not.toHaveBeenCalled();
  });
  it('validates worker batch bounds without scheduling itself or calling Apple',async()=>{
    const {handlers,d}=setup();await expect(handlers.reconcileBatch('',1000)).rejects.toThrow('Invalid batch');expect(d.batch).not.toHaveBeenCalled();
    expect(await handlers.reconcileBatch()).toEqual({cursor:'',completed:0,complete:true});expect(d.api.getTransactionInfo).not.toHaveBeenCalled();
  });
});
