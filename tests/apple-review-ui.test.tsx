// @vitest-environment jsdom
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {MemoryRouter, Routes, Route} from 'react-router-dom';
const mocks=vi.hoisted(()=>({native:{manageSubscriptions:vi.fn(),reviewStatus:vi.fn(),reviewTestRefund:vi.fn(),reviewProducts:vi.fn(),reviewPurchase:vi.fn(),reviewRestore:vi.fn(),reviewFinish:vi.fn(),reviewHistory:vi.fn(),productionStatus:vi.fn(),productionProducts:vi.fn(),productionPurchase:vi.fn(),productionRestore:vi.fn(),productionFinish:vi.fn(),productionHistory:vi.fn(),addListener:vi.fn()},rpc:vi.fn(),session:vi.fn(),invoke:vi.fn(),unsub:vi.fn(),authChanged:undefined as undefined|((event:string,session:{user:{id:string}}|null)=>void),complete:vi.fn(),viewer:{id:'00000000-0000-4000-8000-000000000001',user_metadata:{cinegeek_onboarding_version:0}}}));
vi.mock('../src/lib/storekit',()=>({nativePurchases:mocks.native}));
vi.mock('../src/lib/tier-rpc',()=>({tierRpc:mocks.rpc}));
vi.mock('../src/hooks/use-pro-access',()=>({useProAccess:()=>null}));
vi.mock('../src/integrations/supabase/client',()=>({supabase:{auth:{getSession:mocks.session,onAuthStateChange:(callback:(event:string,session:{user:{id:string}}|null)=>void)=>{mocks.authChanged=callback;return {data:{subscription:{unsubscribe:mocks.unsub}}};}},functions:{invoke:mocks.invoke}}}));
vi.mock('../src/hooks/use-viewer-session',()=>({useViewerSession:()=>mocks.viewer}));
vi.mock('../src/lib/onboarding-service',()=>({completeOnboarding:mocks.complete}));
vi.mock('../src/components/GeekAvatar',()=>({GeekAvatar:()=> <span>Geek</span>}));
import Onboarding from '../src/pages/Onboarding';
import {writeOnboardingDraft,ONBOARDING_KEY} from '../src/lib/onboarding';
import {YourPlan} from '../src/components/YourPlan';
const user='00000000-0000-4000-8000-000000000001';
const config={environment:'Sandbox',salesEnabled:true,restoreEnabled:true};
const receipt={id:'100',accountToken:user,environment:'Sandbox',signedTransactionInfo:'signed-fixture'};
beforeEach(()=>{
  vi.resetAllMocks();localStorage.clear();window.scrollTo=vi.fn();mocks.viewer.user_metadata={[ONBOARDING_KEY]:0};mocks.complete.mockImplementation(async()=>{mocks.viewer.user_metadata={[ONBOARDING_KEY]:1};});mocks.session.mockResolvedValue({data:{session:{user:{id:user},access_token:'fixture'}},error:null});
  mocks.native.productionStatus.mockResolvedValue({enabled:false,environment:'disabled'});mocks.native.reviewStatus.mockResolvedValue({enabled:true,environment:'Sandbox'});
  mocks.rpc.mockResolvedValue({data:config,error:null});
  mocks.native.reviewProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.monthly',name:'Monthly',price:'£8.99'},{id:'app.cinegeek.mobile.pro.annual',name:'Annual',price:'£79.99',monthlyEquivalent:'£6.67'}]});
  mocks.native.reviewPurchase.mockResolvedValue({state:'purchased',receipt});mocks.native.reviewRestore.mockResolvedValue({receipts:[receipt]});
  mocks.invoke.mockResolvedValue({data:{acknowledged:true,environment:'Sandbox',transactionId:'100',plan:'monthly',purchasesEnabled:false},error:null});
  mocks.native.reviewFinish.mockResolvedValue(undefined);
  mocks.native.reviewHistory.mockResolvedValue({receipts:[]});mocks.native.addListener.mockResolvedValue({remove:vi.fn()});
});
afterEach(cleanup);
const show=()=>render(<MemoryRouter><YourPlan/></MemoryRouter>);
const onboard=()=>{writeOnboardingDraft(user,{step:4,titles:[],plan:'annual'});return render(<MemoryRouter initialEntries={['/onboarding']}><Routes><Route path="/onboarding" element={<Onboarding/>}/><Route path="/dashboard" element={<p>Your Home</p>}/></Routes></MemoryRouter>);};
it('uses only the enrolled review endpoint from the normal Profile screen',async()=>{
  show();const button=await screen.findByRole('button',{name:'Choose Monthly'});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Purchase verified. Your plan is refreshing.');
  expect(mocks.rpc).toHaveBeenCalledWith('get_apple_review_configuration');
  expect(mocks.invoke).toHaveBeenCalledWith('apple-review-purchases',expect.objectContaining({body:{signedTransactionInfo:'signed-fixture'}}));
  expect(mocks.native.productionPurchase).not.toHaveBeenCalled();expect(mocks.native.productionFinish).not.toHaveBeenCalled();
  expect(screen.queryByText(/Sandbox testing/)).toBeNull();
});
it.each(['monthly','annual'])('completes onboarding after a verified %s purchase',async plan=>{
  onboard();await waitFor(()=>expect(mocks.native.reviewProducts).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('radio',{name:plan==='annual'?/Annual Pro/:/Monthly Pro/}));
  const button=screen.getByRole('button',{name:`Choose ${plan==='annual'?'Annual':'Monthly'} Pro`});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Your Home');expect(mocks.complete).toHaveBeenCalledTimes(1);
  expect(mocks.native.reviewPurchase).toHaveBeenCalledWith({productId:`app.cinegeek.mobile.pro.${plan}`,accountToken:user});
  expect(mocks.native.reviewFinish).toHaveBeenCalledTimes(1);
});
it('restores from onboarding without initiating another purchase',async()=>{
  onboard();const button=screen.getByRole('button',{name:'Restore purchases'});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Your Home');expect(mocks.native.reviewPurchase).not.toHaveBeenCalled();
});
it.each(['cancelled','pending'])('keeps onboarding and picks intact for %s',async state=>{
  mocks.native.reviewPurchase.mockResolvedValue({state});onboard();const button=await screen.findByRole('button',{name:'Choose Annual Pro'});
  await waitFor(()=>expect(mocks.native.reviewProducts).toHaveBeenCalled());await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await waitFor(()=>expect(mocks.native.reviewPurchase).toHaveBeenCalled());
  expect(mocks.complete).not.toHaveBeenCalled();expect(mocks.invoke).not.toHaveBeenCalled();expect(screen.queryByText('Your Home')).toBeNull();
});
it('does not complete onboarding or finish the receipt when server verification fails',async()=>{
  mocks.invoke.mockResolvedValue({data:null,error:{message:'offline'}});onboard();const button=await screen.findByRole('button',{name:'Choose Annual Pro'});
  await waitFor(()=>expect(mocks.native.reviewProducts).toHaveBeenCalled());await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Purchase verification is pending. Restore to retry.');expect(mocks.complete).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});
it('does not purchase again if saving onboarding fails after a verified purchase',async()=>{
  mocks.complete.mockRejectedValueOnce(Error('offline'));onboard();const button=await screen.findByRole('button',{name:'Choose Annual Pro'});
  await waitFor(()=>expect(mocks.native.reviewProducts).toHaveBeenCalled());await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'Continue to CineGeek'}));
  await screen.findByText('Your Home');expect(mocks.native.reviewPurchase).toHaveBeenCalledTimes(1);
});
it('offers a retry when the subscription service is unavailable',async()=>{
  mocks.rpc.mockResolvedValue({data:{...config,salesEnabled:false,restoreEnabled:false},error:null});show();await waitFor(()=>expect(mocks.rpc).toHaveBeenCalled());
  await screen.findByRole('button',{name:'Try again'});
  expect((screen.getByRole('button',{name:'Choose Monthly'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('Purchases coming soon')).toBeNull();
  expect(mocks.native.reviewProducts).not.toHaveBeenCalled();expect(mocks.native.reviewPurchase).not.toHaveBeenCalled();
});
it('rejects an acknowledgement from the other environment',async()=>{
  mocks.invoke.mockResolvedValue({data:{acknowledged:true,environment:'Production',transactionId:'100',plan:'annual',purchasesEnabled:true},error:null});show();fireEvent.click(await screen.findByRole('button',{name:'Choose Annual'}));
  await screen.findByText('Purchase verification is pending. Restore to retry.');expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});
it('uses localized Apple prices on onboarding, with the annual billing total visible',async()=>{
  mocks.native.reviewProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.monthly',name:'Monthly',price:'€10.99'},{id:'app.cinegeek.mobile.pro.annual',name:'Annual',price:'€99.99',monthlyEquivalent:'€8.33',annualSavingPercent:24}]});onboard();
  await screen.findByText('€99.99');expect(document.querySelector('.annual-plan .onboarding-price strong')?.textContent).toBe('€99.99');expect(screen.getByText('Equivalent to €8.33 / month')).toBeTruthy();expect(screen.getByText('Save 24%')).toBeTruthy();expect(screen.queryByText('Save 30%')).toBeNull();expect(screen.getByText('€10.99')).toBeTruthy();
  expect(screen.queryByText('£6.67')).toBeNull();
});

it('can open Apple subscription management when the billing server is unavailable',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{message:'offline'}});show();
  fireEvent.click(await screen.findByRole('button',{name:'Manage subscription'}));
  await waitFor(()=>expect(mocks.native.manageSubscriptions).toHaveBeenCalledWith({environment:'Sandbox'}));
  expect(mocks.native.reviewPurchase).not.toHaveBeenCalled();expect(mocks.invoke).not.toHaveBeenCalled();
});
it('never delivers or finishes a receipt after the CineGeek account changes',async()=>{
  let resolve!: (value:unknown)=>void;mocks.native.reviewPurchase.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  show();const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await waitFor(()=>expect(mocks.native.reviewPurchase).toHaveBeenCalled());
  mocks.session.mockResolvedValue({data:{session:{user:{id:'00000000-0000-4000-8000-000000000002'},access_token:'second'}},error:null});
  resolve({state:'purchased',receipt});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(mocks.invoke).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});
it('opens only one purchase sheet for repeated taps',async()=>{
  let resolve!: (value:unknown)=>void;mocks.native.reviewPurchase.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  show();const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);fireEvent.click(button);
  await waitFor(()=>expect(mocks.native.reviewPurchase).toHaveBeenCalledTimes(1));resolve({state:'cancelled'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));expect(mocks.invoke).not.toHaveBeenCalled();
});

it('explains why plan buttons are busy during receipt recovery, then allows Monthly',async()=>{
  let recover!: (value:unknown)=>void;
  mocks.native.reviewHistory.mockImplementation(()=>new Promise(r=>{recover=r;}));
  show();await screen.findByText('Checking existing purchases…');
  const button=screen.getByRole('button',{name:'Choose Monthly'});
  expect((button as HTMLButtonElement).disabled).toBe(true);
  recover({receipts:[]});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);await screen.findByText('Purchase verified. Your plan is refreshing.');
  expect(mocks.native.reviewPurchase).toHaveBeenCalledWith({productId:'app.cinegeek.mobile.pro.monthly',accountToken:user});
});
it('shows an account mismatch beside the plans without delivering or finishing a receipt',async()=>{
  const message='This Apple purchase belongs to a different CineGeek account. Sign in to that account to restore it.';
  mocks.native.reviewPurchase.mockRejectedValue(Error(message));
  show();const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  const feedback=await screen.findByText(message);
  expect(feedback.closest('[role="status"]')).toBeTruthy();
  expect(feedback.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
  expect((button as HTMLButtonElement).disabled).toBe(false);
});
it('reports cancellation on the normal plan screen without changing access',async()=>{
  mocks.native.reviewPurchase.mockResolvedValue({state:'cancelled'});show();
  const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Purchase cancelled. Your plan has not changed.');
  expect(mocks.invoke).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});


it('hides refund tests unless the native Debug Sandbox gate explicitly allows them',async()=>{
  show();await screen.findByRole('button',{name:'Choose Monthly'});
  expect(screen.queryByRole('button',{name:'Request Sandbox refund'})).toBeNull();
});
it('requests a test refund only for the current enrolled Sandbox account without granting access',async()=>{
  mocks.native.reviewStatus.mockResolvedValue({enabled:true,environment:'Sandbox',refundTestingEnabled:true});
  mocks.native.reviewTestRefund.mockResolvedValue({state:'submitted'});show();
  const button=await screen.findByRole('button',{name:'Request Sandbox refund',hidden:true});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await screen.findByText('Apple’s Sandbox refund sheet closed. A refund is confirmed only after Apple sends a verified result.');
  expect(mocks.native.reviewTestRefund).toHaveBeenCalledWith({accountToken:user});
  expect(mocks.invoke).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});
it('rechecks enrollment before requesting a Sandbox refund',async()=>{
  mocks.native.reviewStatus.mockResolvedValue({enabled:true,environment:'Sandbox',refundTestingEnabled:true});show();
  const button=await screen.findByRole('button',{name:'Request Sandbox refund',hidden:true});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));
  mocks.rpc.mockResolvedValue({data:{...config,salesEnabled:false,restoreEnabled:false},error:null});fireEvent.click(button);
  await screen.findByText('Sandbox tests are unavailable for this account.');
  expect(mocks.native.reviewTestRefund).not.toHaveBeenCalled();
});


it.each(['TOKEN_REFRESHED','SIGNED_IN'])('keeps a purchase alive through same-account %s after Apple returns',async event=>{
  let resolve!:(value:unknown)=>void;
  mocks.native.reviewPurchase.mockImplementation(()=>new Promise(r=>{resolve=r;}));show();
  const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await waitFor(()=>expect(mocks.native.reviewPurchase).toHaveBeenCalledTimes(1));
  mocks.authChanged?.(event,{user:{id:user}});
  resolve({state:'purchased',receipt});await screen.findByText('Purchase verified. Your plan is refreshing.');
  expect(mocks.invoke).toHaveBeenCalledTimes(1);expect(mocks.native.reviewFinish).toHaveBeenCalledTimes(1);
});
it('invalidates an in-flight purchase on sign-out even if the old session response is cached',async()=>{
  let resolve!:(value:unknown)=>void;
  mocks.native.reviewPurchase.mockImplementation(()=>new Promise(r=>{resolve=r;}));show();
  const button=await screen.findByRole('button',{name:'Choose Monthly'});
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
  await waitFor(()=>expect(mocks.native.reviewPurchase).toHaveBeenCalledTimes(1));
  mocks.authChanged?.('SIGNED_OUT',null);resolve({state:'purchased',receipt});
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Opening Apple…'})).toBeNull());
  expect(mocks.invoke).not.toHaveBeenCalled();expect(mocks.native.reviewFinish).not.toHaveBeenCalled();
});

it('does not mix USD estimates with an Apple price that lacks a monthly equivalent',async()=>{
 mocks.native.reviewProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.annual',name:'Annual',price:'€99.99'}]});onboard();
 await screen.findByText('€99.99');expect(screen.getByText('/ year')).toBeTruthy();
 expect(screen.queryByText('USD 4.17')).toBeNull();
});

it.each([undefined, NaN, -1, 100, 12.5])('omits an unavailable or invalid localized saving (%s)', async annualSavingPercent => {
  mocks.native.reviewProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.monthly',name:'Monthly',price:'¥800'},{id:'app.cinegeek.mobile.pro.annual',name:'Annual',price:'¥8000',monthlyEquivalent:'¥667',annualSavingPercent}]});
  onboard();await screen.findByText('¥8000');
  expect(screen.queryByText(/Save \d+%/)).toBeNull();
  expect(screen.getByText('Equivalent to ¥667 / month')).toBeTruthy();
});
it('shows the full annual charge prominently on Profile, with monthly equivalent subordinate',async()=>{
 show();await screen.findByText('£79.99');
 expect(document.querySelector('.plan-option-annual .plan-price strong')?.textContent).toBe('£79.99');
 expect(document.querySelector('.plan-option-annual .plan-price-note')?.textContent).toContain('£6.67');
 expect(screen.getByRole('link',{name:'Terms of Use'})).toBeTruthy();expect(screen.getByRole('link',{name:'Privacy Policy'})).toBeTruthy();
});
it('restores a lost guest receipt explicitly, then finishes its original Apple token only after verification',async()=>{
 const previous='00000000-0000-4000-8000-000000000002';mocks.native.reviewRestore.mockResolvedValue({receipts:[{...receipt,accountToken:previous}]});
 show();const button=screen.getByRole('button',{name:'Restore purchases'});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
 await screen.findByText('Purchases restored. Your plan is refreshing.');
 expect(mocks.invoke).toHaveBeenCalledWith('apple-review-purchases',expect.objectContaining({body:{signedTransactionInfo:'signed-fixture',restore:true}}));
 expect(mocks.native.reviewFinish).toHaveBeenCalledWith({id:'100',accountToken:previous});
});
it('keeps a restored subscription token for a later plan change without changing guest identity',async()=>{
 const original='00000000-0000-4000-8000-000000000002';mocks.rpc.mockResolvedValue({data:{...config,purchaseAccountToken:original},error:null});
 mocks.native.reviewPurchase.mockResolvedValue({state:'purchased',receipt:{...receipt,accountToken:original}});
 show();const button=await screen.findByRole('button',{name:'Choose Annual'});await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);
 await screen.findByText('Purchase verified. Your plan is refreshing.');
 expect(mocks.native.reviewPurchase).toHaveBeenCalledWith({productId:'app.cinegeek.mobile.pro.annual',accountToken:original});
 expect(mocks.invoke).toHaveBeenCalledWith('apple-review-purchases',expect.objectContaining({headers:{Authorization:'Bearer fixture'},body:{signedTransactionInfo:'signed-fixture'}}));
});
