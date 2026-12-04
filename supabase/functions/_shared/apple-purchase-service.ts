import {APPLE_BUNDLE_ID} from './storekit-catalog.ts';
import {verifyApplePurchase,type AppleEnvironment,type AppleApi,type AppleVerification,type VerifiedSandboxPurchase} from './apple-purchase-verification.ts';

export interface AppleNotification {
  version?:string;notificationUUID?:string;notificationType?:string;signedDate?:number;
  data?:{environment?:string;bundleId?:string;signedTransactionInfo?:string};
}
export interface SandboxDeliveryDeps {
  enabled:boolean;
  verifier:AppleVerification & {verifyAndDecodeNotification(jws:string):Promise<AppleNotification>};
  api:AppleApi;
  authenticate(bearer:string):Promise<string|null>;
  canDeliver(account:string):Promise<boolean>;
  deliver(account:string,purchase:VerifiedSandboxPurchase,notificationId?:string):Promise<unknown>;
  // Only the server ledger can resolve a previously restored guest purchase.
  owner?(originalId:string,accountToken:string):Promise<string|null>;
  restoreGuest?(account:string,purchase:VerifiedSandboxPurchase):Promise<unknown>;
  batch(after:string,limit:number):Promise<Array<{transaction_id:string;user_id:string}>>;
  now?:()=>number;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
class InputError extends Error {constructor(readonly status:number,readonly code:string){super(code);}}
const reply=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
async function body(req:Request,key:string):Promise<{receipt:string;restore:boolean}> {
  if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new InputError(415,'json_required');
  if(Number(req.headers.get('content-length'))>30000)throw new InputError(413,'receipt_too_large');
  const reader=req.body?.getReader();if(!reader)throw new InputError(400,'receipt_required');
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  req.signal.addEventListener('abort',cancel,{once:true});
  let size=0,text='';const decoder=new TextDecoder();
  try {
    req.signal.throwIfAborted();
    while(true){const {done,value}=await reader.read();req.signal.throwIfAborted();if(done)break;size+=value.byteLength;
      if(size>30000){await reader.cancel();throw new InputError(413,'receipt_too_large');}text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();
  }finally{req.signal.removeEventListener('abort',cancel);reader.releaseLock();}
  let parsed:Record<string,unknown>;try{parsed=JSON.parse(text);}catch{throw new InputError(400,'invalid_json');}
  const restore=key==='signedTransactionInfo'&&parsed?.restore===true;
  if(!parsed||Array.isArray(parsed)||Object.keys(parsed).sort().join(',')!==[key,...(restore?['restore']:[])].sort().join(',')||typeof parsed[key]!=='string'
    ||parsed[key].length<10||parsed[key].length>24000)throw new InputError(400,'invalid_receipt');
  return {receipt:parsed[key],restore};
}

// No listener is started here. Each default-off service factory pins its
// environment and database; requests cannot choose either. Never accepts a
// client account ID, decoded transaction, price, credit count or plan.
export function applePurchaseHandlers(deps:SandboxDeliveryDeps,environment:AppleEnvironment) {
  if(!['Sandbox','Production'].includes(environment))throw Error('Invalid Apple environment');
  const reconcile=(receipt:string,account:string)=>verifyApplePurchase(receipt,account,deps,environment);
  const receiptPurchase=async(receipt:string)=>{
    const signed=await deps.verifier.verifyAndDecodeTransaction(receipt);
    if(!uuid.test(signed.appAccountToken??''))throw new InputError(400,'invalid_receipt');
    return reconcile(receipt,signed.appAccountToken!.toLowerCase());
  };
  const owner=(purchase:VerifiedSandboxPurchase)=>deps.owner
    ?deps.owner(purchase.transaction.originalId,purchase.transaction.accountToken)
    :Promise.resolve(purchase.transaction.accountToken);
  const acknowledged=(ack:unknown)=>{
    if(!ack||typeof ack!=='object'||!('acknowledged' in ack)||ack.acknowledged!==true)throw Error('Durable acknowledgement missing');
    return ack;
  };
  const persist=async(account:string,purchase:VerifiedSandboxPurchase,notificationId?:string)=>{
    const ack=await deps.deliver(account,purchase,notificationId);
    return acknowledged(ack);
  };
  async function handle(req:Request,action:()=>Promise<unknown>) {
    if(!deps.enabled)return reply(503,{error:'purchases_disabled'});
    if(req.method!=='POST')return reply(405,{error:'post_required'});
    try{return reply(200,await action());}
    catch(error){
      if(error instanceof InputError)return reply(error.status,{error:error.code});
      // Verification/API/database failures cannot acknowledge or finish a
      // purchase. Do not log JWS, bearer tokens or signing keys to the client.
      return reply(503,{error:'purchase_verification_pending'});
    }
  }
  return {
    purchase:(req:Request)=>handle(req,async()=>{
      const authorization=req.headers.get('authorization')??'';
      if(!/^Bearer [^\s]{1,8192}$/.test(authorization))throw new InputError(401,'sign_in_required');
      const account=await deps.authenticate(authorization.slice(7));
      if(!account||!uuid.test(account))throw new InputError(401,'sign_in_required');
      if(!await deps.canDeliver(account))throw new InputError(403,environment==='Sandbox'?'sandbox_account_required':'purchase_delivery_disabled');
      const {receipt,restore}=await body(req,'signedTransactionInfo');
      const verified=await receiptPurchase(receipt);
      req.signal.throwIfAborted();
      if(restore&&deps.restoreGuest){
        const ack=await deps.restoreGuest(account,verified);
        if(ack&&typeof ack==='object'&&'error' in ack&&ack.error==='purchase_account_required')throw new InputError(409,'purchase_account_required');
        return acknowledged(ack);
      }
      if(await owner(verified)!==account)throw new InputError(409,'purchase_account_required');
      return persist(account,verified);
    }),
    notification:(req:Request)=>handle(req,async()=>{
      const {receipt:signed}=await body(req,'signedPayload');
      const event=await deps.verifier.verifyAndDecodeNotification(signed);
      const now=(deps.now??Date.now)();
      if(event.version!=='2.0'||!uuid.test(event.notificationUUID??'')||!event.notificationType
        ||!Number.isSafeInteger(event.signedDate)||event.signedDate!<0||event.signedDate!>now+60000
        ||event.data?.environment!==environment||event.data?.bundleId!==APPLE_BUNDLE_ID)throw new InputError(400,'invalid_notification');
      if(event.notificationType==='TEST')return {acknowledged:true,test:true};
      const receipt=event.data.signedTransactionInfo;
      if(!receipt)throw new InputError(422,'unsupported_notification');
      const transaction=await deps.verifier.verifyAndDecodeTransaction(receipt);
      // The outer signature does not replace verification of the inner JWS.
      if(transaction.environment!==environment||transaction.bundleId!==APPLE_BUNDLE_ID
        ||!uuid.test(transaction.appAccountToken??''))throw new InputError(400,'invalid_notification_transaction');
      const signedAccount=transaction.appAccountToken!.toLowerCase();
      if(!/^\d{1,30}$/.test(transaction.originalTransactionId??''))throw new InputError(400,'invalid_notification_transaction');
      const account=deps.owner?await deps.owner(transaction.originalTransactionId!,signedAccount):signedAccount;
      if(!account||!await deps.canDeliver(account))return {acknowledged:true,ignored:'account_not_enrolled'};
      // Notification names (including REFUND_REVERSED) are hints to reconcile,
      // never direct grant instructions. Delayed events re-read current Apple
      // state, so a stale refund/renewal cannot overwrite a newer snapshot.
      const verified=await reconcile(receipt,signedAccount);
      req.signal.throwIfAborted();
      return persist(account,verified,event.notificationUUID);
    }),
    async reconcileBatch(after='',limit=50) {
      if(!deps.enabled)throw Error('Purchases disabled');
      if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid batch');
      const rows=await deps.batch(after,limit);
      if(rows.length>limit)throw Error('Invalid batch response');
      let cursor=after,completed=0;
      // Deliberately serial. Stop on any failure and retain the last durable
      // cursor; an operator/worker can retry without granting credits twice.
      for(const row of rows) {
        try {
          if(!uuid.test(row.user_id)||!/^\d{1,30}$/.test(row.transaction_id)||row.transaction_id<=cursor)throw Error('Invalid batch entry');
          if(await deps.canDeliver(row.user_id)) {
            const fresh=await deps.api.getTransactionInfo(row.transaction_id);
            if(!fresh.signedTransactionInfo)throw Error('Apple receipt unavailable');
            const verified=await receiptPurchase(fresh.signedTransactionInfo);
            const currentOwner=await owner(verified);
            if(currentOwner&&await deps.canDeliver(currentOwner))await persist(currentOwner,verified);
          }
          cursor=row.transaction_id;completed++;
        }catch{return {cursor,completed,complete:false,error:'reconciliation_pending'};}
      }
      return {cursor,completed,complete:rows.length<limit};
    },
  };
}

export function sandboxPurchaseHandlers(deps:SandboxDeliveryDeps) {
  return applePurchaseHandlers(deps,'Sandbox');
}
