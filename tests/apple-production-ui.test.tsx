// @vitest-environment jsdom
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {MemoryRouter} from 'react-router-dom';
const mocks=vi.hoisted(()=>({native:{productionStatus:vi.fn(),productionProducts:vi.fn(),productionPurchase:vi.fn(),productionRestore:vi.fn(),productionFinish:vi.fn(),productionHistory:vi.fn(),addListener:vi.fn()},rpc:vi.fn(),session:vi.fn(),invoke:vi.fn(),unsub:vi.fn()}));
vi.mock('../src/lib/storekit',()=>({nativePurchases:mocks.native}));
vi.mock('../src/lib/tier-rpc',()=>({tierRpc:mocks.rpc}));
vi.mock('../src/hooks/use-pro-access',()=>({useProAccess:()=>null}));
vi.mock('../src/integrations/supabase/client',()=>({supabase:{auth:{getSession:mocks.session,onAuthStateChange:()=>({data:{subscription:{unsubscribe:mocks.unsub}}})},functions:{invoke:mocks.invoke}}}));
import {YourPlan} from '../src/components/YourPlan';
const user='00000000-0000-4000-8000-000000000001';
const config={environment:'Production',salesEnabled:true,restoreEnabled:true};
const receipt={id:'100',accountToken:user,environment:'Production',signedTransactionInfo:'signed-fixture'};
beforeEach(()=>{
  vi.resetAllMocks();mocks.session.mockResolvedValue({data:{session:{user:{id:user},access_token:'fixture'}},error:null});
  mocks.native.productionStatus.mockResolvedValue({enabled:true,environment:'Production'});
  mocks.rpc.mockResolvedValue({data:config,error:null});
  mocks.native.productionProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.monthly',name:'Monthly',price:'£8.99'},{id:'app.cinegeek.mobile.pro.annual',name:'Annual',price:'£79.99',monthlyEquivalent:'£6.67'}]});
  mocks.native.productionPurchase.mockResolvedValue({state:'purchased',receipt});mocks.native.productionRestore.mockResolvedValue({receipts:[receipt]});
  mocks.invoke.mockResolvedValue({data:{acknowledged:true,environment:'Production',transactionId:'100',plan:'monthly',purchasesEnabled:false},error:null});
  mocks.native.productionFinish.mockResolvedValue(undefined);
  mocks.native.productionHistory.mockResolvedValue({receipts:[]});mocks.native.addListener.mockResolvedValue({remove:vi.fn()});
});
afterEach(cleanup);
const show=()=>render(<MemoryRouter><YourPlan/></MemoryRouter>);
it('keeps ordinary builds disabled without contacting the server',async()=>{
  mocks.native.productionStatus.mockResolvedValue({enabled:false,environment:'disabled'});show();await waitFor(()=>expect(mocks.native.productionStatus).toHaveBeenCalled());
  await screen.findByRole('button',{name:'Try again'});
  expect((screen.getByRole('button',{name:'Choose Monthly'}) as HTMLButtonElement).disabled).toBe(true);
  expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.native.productionPurchase).not.toHaveBeenCalled();
});
it('allows restore independently of new sales',async()=>{
  mocks.rpc.mockResolvedValue({data:{...config,salesEnabled:false},error:null});show();
  const restore=screen.getByRole('button',{name:'Restore purchases'});await waitFor(()=>expect((restore as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(restore);await screen.findByText('Purchases restored. Your plan is refreshing.');
  expect(mocks.native.productionFinish).toHaveBeenCalledWith({id:'100',accountToken:user});expect(mocks.native.productionPurchase).not.toHaveBeenCalled();
});
it('rechecks the sales switch on tap before showing Apple’s purchase sheet',async()=>{
  show();const choose=await screen.findByRole('button',{name:'Choose Monthly'});mocks.rpc.mockResolvedValue({data:{...config,salesEnabled:false},error:null});
  fireEvent.click(choose);await screen.findByText('Subscriptions are temporarily unavailable. Please try again.');expect(mocks.native.productionPurchase).not.toHaveBeenCalled();
});
it.each(['Monthly','Annual'])('sends %s through native purchase, verification and finish in order',async plan=>{
  show();fireEvent.click(await screen.findByRole('button',{name:`Choose ${plan}`}));await screen.findByText('Purchase verified. Your plan is refreshing.');
  expect(mocks.native.productionPurchase).toHaveBeenCalledWith({productId:`app.cinegeek.mobile.pro.${plan.toLowerCase()}`,accountToken:user});
  expect(mocks.invoke).toHaveBeenCalledWith('apple-purchases',expect.objectContaining({body:{signedTransactionInfo:'signed-fixture'}}));
  expect(mocks.native.productionFinish).toHaveBeenCalledTimes(1);
});
it('shows pending approval without sending an invented receipt',async()=>{
  mocks.native.productionPurchase.mockResolvedValue({state:'pending'});show();fireEvent.click(await screen.findByRole('button',{name:'Choose Monthly'}));
  await screen.findByText('Waiting for Apple’s approval. Your plan has not changed yet.');expect(mocks.invoke).not.toHaveBeenCalled();
});
it('does not finish a purchase when verification is unavailable',async()=>{
  mocks.invoke.mockResolvedValue({data:null,error:{message:'offline'}});show();fireEvent.click(await screen.findByRole('button',{name:'Choose Monthly'}));
  await screen.findByText('Purchase verification is pending. Restore to retry.');expect(mocks.native.productionFinish).not.toHaveBeenCalled();
});

it('recovers unfinished receipts on opening the plan screen without opening a purchase sheet',async()=>{
  mocks.native.productionHistory.mockResolvedValue({receipts:[receipt]});show();
  await waitFor(()=>expect(mocks.native.productionFinish).toHaveBeenCalledWith({id:'100',accountToken:user}));
  expect(mocks.native.productionPurchase).not.toHaveBeenCalled();expect(mocks.native.productionRestore).not.toHaveBeenCalled();
});
