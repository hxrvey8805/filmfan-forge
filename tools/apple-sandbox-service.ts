import {createClient} from '@supabase/supabase-js';
import {AppStoreServerAPIClient,Environment} from '@apple/app-store-server-library';
import {appleSandboxVerifier} from './apple-sandbox-verifier.ts';
import {APPLE_BUNDLE_ID} from '../supabase/functions/_shared/storekit-catalog.ts';
import {sandboxPurchaseHandlers} from '../supabase/functions/_shared/apple-purchase-service.ts';

export interface SandboxServiceConfig {
  enabled:boolean;projectRef:string;supabaseUrl:string;serviceKey:string;
  signingKey:string;keyId:string;issuerId:string;
}
export function assertIsolatedSandbox(config:Pick<SandboxServiceConfig,'projectRef'|'supabaseUrl'>) {
  // Current production ref is public configuration, not a credential. Neither
  // an env toggle nor a test receipt may send Sandbox grants into this project.
  const productionRef='pginaazhujdtcjonxjrh';
  if(!/^[a-z]{20}$/.test(config.projectRef)||config.projectRef===productionRef
    ||config.supabaseUrl!==`https://${config.projectRef}.supabase.co`)throw Error('A separate Apple Sandbox project is required');
}

// Prepared server-only factory. No environment is read, HTTP server started,
// job scheduled, credential created or deployment performed at import time.
// The app/lab cannot import this module. Existing native purchases stay off.
export function createIsolatedSandboxService(config:SandboxServiceConfig) {
  assertIsolatedSandbox(config);
  if(!config.enabled)throw Error('Sandbox service is disabled');
  if(!config.serviceKey||!config.signingKey||!config.keyId||!config.issuerId)throw Error('Sandbox credentials are not configured');
  const db=createClient(config.supabaseUrl,config.serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const rpc=async(name:string,args:Record<string,unknown>)=>{
    const {data,error}=await db.rpc(name,args);if(error)throw Error('Sandbox persistence unavailable');return data;
  };
  return sandboxPurchaseHandlers({enabled:true,verifier:appleSandboxVerifier(),
    api:new AppStoreServerAPIClient(config.signingKey,config.keyId,config.issuerId,APPLE_BUNDLE_ID,Environment.SANDBOX),
    authenticate:async bearer=>{const {data,error}=await db.auth.getUser(bearer);return error?null:data.user?.id??null;},
    canDeliver:async account=>(await rpc('apple_sandbox_can_deliver',{p_user:account}))===true,
    deliver:(account,purchase,notificationId)=>rpc('apple_sandbox_deliver',{
      p_user:account,p_verified:purchase,p_notification:notificationId??null}),
    batch:(after,limit)=>rpc('apple_sandbox_reconcile_batch',{p_after:after,p_limit:limit}),
  });
}
