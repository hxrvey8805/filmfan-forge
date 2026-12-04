import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({verifier:vi.fn(),api:vi.fn(),authenticate:vi.fn(),fetch:vi.fn(),handlers:vi.fn()}));
vi.mock('@apple/app-store-server-library',()=>({Environment:{PRODUCTION:'Production',SANDBOX:'Sandbox'},
  SignedDataVerifier:class {constructor(...args:unknown[]){mocks.verifier(...args);}},
  AppStoreServerAPIClient:class {constructor(...args:unknown[]){mocks.api(...args);}},
}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getUser:mocks.authenticate}})}));
vi.mock('../supabase/functions/_shared/apple-purchase-service.ts',()=>({applePurchaseHandlers:(...args:unknown[])=>{mocks.handlers(...args);return {};}}));
import {createReviewPurchaseService,createProductionPurchaseService,LIVE_PROJECT_REF,APPLE_APP_ID} from '../tools/apple-production-service';
const config={enabled:true,projectRef:LIVE_PROJECT_REF,supabaseUrl:`https://${LIVE_PROJECT_REF}.supabase.co`,publicKey:'fixture-public',ledgerSecret:'a'.repeat(64),signingKey:'fixture-signing',keyId:'fixture-key-id',issuerId:'fixture-issuer'};
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('fetch',mocks.fetch);mocks.fetch.mockImplementation(async()=>Response.json({data:true}));});
afterEach(()=>vi.unstubAllGlobals());
it.each(['Sandbox','Production'] as const)('pins every verifier, Apple API and database operation to %s',async environment=>{
  const service=environment==='Sandbox'?createReviewPurchaseService(config):createProductionPurchaseService(config);
  expect(mocks.verifier).toHaveBeenCalledWith(expect.any(Array),true,environment,'app.cinegeek.mobile',environment==='Production'?APPLE_APP_ID:undefined);
  expect(mocks.api).toHaveBeenCalledWith('fixture-signing','fixture-key-id','fixture-issuer','app.cinegeek.mobile',environment);
  expect(mocks.handlers.mock.calls[0][1]).toBe(environment);
  const deps=mocks.handlers.mock.calls[0][0],prefix=environment==='Sandbox'?'apple_review':'apple_production';
  await deps.canDeliver('account');await deps.deliver('account',{verified:'fixture'},'notification');await deps.batch('',5);
  await service.claimRecovery();await service.finishRecovery('lease','','100',false,true);
  expect(mocks.fetch.mock.calls.map(c=>JSON.parse(c[1].body).name)).toEqual(['can_deliver','deliver','reconcile_batch','claim_recovery','finish_recovery'].map(s=>`${prefix}_${s}`));
  for(const [url,options] of mocks.fetch.mock.calls){
    expect(url).toBe(`https://${LIVE_PROJECT_REF}.supabase.co/functions/v1/apple-billing-ledger`);
    expect(options.redirect).toBe('error');
  }
});
it('cannot create the review service while verification is disabled',()=>{
  expect(()=>createReviewPurchaseService({...config,enabled:false})).toThrow('disabled');expect(mocks.verifier).not.toHaveBeenCalled();expect(mocks.fetch).not.toHaveBeenCalled();
});
it('authenticates the app session and surfaces no database credentials to its caller',async()=>{
  createReviewPurchaseService(config);const deps=mocks.handlers.mock.calls[0][0];
  mocks.authenticate.mockResolvedValue({data:{user:{id:'account'}},error:null});expect(await deps.authenticate('app-token')).toBe('account');
  mocks.authenticate.mockResolvedValue({data:{user:null},error:{message:'expired'}});expect(await deps.authenticate('expired')).toBeNull();
  mocks.fetch.mockResolvedValue(new Response('private detail',{status:500}));await expect(deps.canDeliver('account')).rejects.toThrow('Purchase persistence unavailable');
});
