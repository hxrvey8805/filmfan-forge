import {readFileSync} from 'node:fs';
import {AppStoreServerAPIClient,Environment,SignedDataVerifier} from '@apple/app-store-server-library';
import {APPLE_BUNDLE_ID} from '../supabase/functions/_shared/storekit-catalog.ts';
import {verifySandboxPurchase} from '../supabase/functions/_shared/apple-purchase-verification.ts';

// Shared by the isolated Sandbox service. Never bundle this into the app.
// The private key stays on the server; no production mode is supported.
export function appleSandboxVerifier() {
  return new SignedDataVerifier(['AppleRootCA-G2.cer','AppleRootCA-G3.cer'].map(name=>
    readFileSync(new URL(`./apple-pki/${name}`,import.meta.url))),true,Environment.SANDBOX,APPLE_BUNDLE_ID);
}
export function createSandboxPurchaseVerifier(config:{signingKey:string;keyId:string;issuerId:string}) {
  if(!config.signingKey||!config.keyId||!config.issuerId)throw Error('Apple Sandbox is not configured');
  const verifier=appleSandboxVerifier();
  const api=new AppStoreServerAPIClient(config.signingKey,config.keyId,config.issuerId,APPLE_BUNDLE_ID,Environment.SANDBOX);
  return (receipt:string,authenticatedAccountId:string)=>verifySandboxPurchase(receipt,authenticatedAccountId,{verifier,api});
}
