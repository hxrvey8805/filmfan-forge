// @vitest-environment jsdom
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi,it,expect,beforeEach,afterEach} from 'vitest';
import AppleSandboxLab from '../src/pages/AppleSandboxLab';
const mocks=vi.hoisted(()=>({native:{sandboxStatus:vi.fn(),sandboxProducts:vi.fn(),sandboxPurchase:vi.fn(),sandboxHistory:vi.fn(),sandboxRestore:vi.fn(),sandboxFinish:vi.fn()},
  db:{auth:{signInWithPassword:vi.fn(),getSession:vi.fn(),refreshSession:vi.fn(),signOut:vi.fn()},rpc:vi.fn()},create:vi.fn(),send:vi.fn()}));
vi.mock('../src/lib/storekit',()=>({nativePurchases:mocks.native}));
vi.mock('../src/lib/apple-sandbox-client',async importOriginal=>({...await importOriginal<object>(),createSandboxClient:mocks.create,sendSandboxReceipt:mocks.send}));
const id='00000000-0000-4000-8000-000000000001';
const session={user:{id},access_token:'sandbox-session',expires_at:Date.now()/1000+3600};
const receipt={id:'100',accountToken:id,environment:'Sandbox',signedTransactionInfo:'signed-test-receipt'};
beforeEach(()=>{
  vi.resetAllMocks();localStorage.setItem('live-session','unchanged');
  mocks.create.mockReturnValue(mocks.db);
  mocks.native.sandboxStatus.mockResolvedValue({enabled:true,environment:'Sandbox'});
  mocks.native.sandboxProducts.mockResolvedValue({products:[{id:'app.cinegeek.mobile.pro.monthly',name:'Monthly Pro',price:'£8.99'}]});
  mocks.native.sandboxHistory.mockResolvedValue({receipts:[]});mocks.native.sandboxRestore.mockResolvedValue({receipts:[]});
  mocks.native.sandboxFinish.mockResolvedValue(undefined);
  mocks.db.auth.signInWithPassword.mockResolvedValue({data:{user:{id},session}});
  mocks.db.auth.getSession.mockResolvedValue({data:{session}});mocks.db.auth.signOut.mockResolvedValue({error:null});
  mocks.db.rpc.mockImplementation(async name=>({data:name==='get_cinegeek_access'?{userId:id,plan:'free',purchasesEnabled:false}:{mode:'beta'}}));
  mocks.send.mockResolvedValue({acknowledged:true,environment:'Sandbox',transactionId:'100',purchasesEnabled:false});
});
afterEach(cleanup);
async function open(){render(<MemoryRouter><AppleSandboxLab/></MemoryRouter>);await waitFor(()=>expect((screen.getByRole('button',{name:'Sign in to Sandbox'}) as HTMLButtonElement).disabled).toBe(false));}
async function login(){await open();fireEvent.change(screen.getByLabelText('Test login email'),{target:{value:'tester@example.test'}});fireEvent.change(screen.getByLabelText('Test password'),{target:{value:'test-input-only'}});fireEvent.click(screen.getByRole('button',{name:'Sign in to Sandbox'}));await screen.findByText('Server test plan: free');await waitFor(()=>expect((screen.getByRole('button',{name:'Test Monthly purchase'}) as HTMLButtonElement).disabled).toBe(false));}
it('keeps both authentication and products off outside a verified Sandbox build',async()=>{
  mocks.native.sandboxStatus.mockResolvedValue({enabled:true,environment:'Production'});
  render(<MemoryRouter><AppleSandboxLab/></MemoryRouter>);await screen.findByText(/Open the CineGeek Apple Sandbox Debug scheme/);
  expect(mocks.create).not.toHaveBeenCalled();expect(mocks.native.sandboxProducts).not.toHaveBeenCalled();
});
it('uses the signed-in Sandbox UUID and shows only the server plan after successful delivery',async()=>{
  await login();mocks.native.sandboxPurchase.mockResolvedValue({state:'purchased',receipt});
  mocks.db.rpc.mockImplementation(async name=>({data:name==='get_cinegeek_access'?{userId:id,plan:'monthly',purchasesEnabled:false}:{mode:'beta'}}));
  fireEvent.click(screen.getByRole('button',{name:'Test Monthly purchase'}));await screen.findByText('Server test plan: monthly');
  expect(mocks.native.sandboxPurchase).toHaveBeenCalledWith({productId:'app.cinegeek.mobile.pro.monthly',accountToken:id});
  expect(mocks.native.sandboxFinish).toHaveBeenCalledWith({id:'100',accountToken:id});expect(localStorage.getItem('live-session')).toBe('unchanged');
});
it.each(['pending','cancelled'])('does not grant or finish %s',async state=>{
  await login();mocks.native.sandboxPurchase.mockResolvedValue({state});fireEvent.click(screen.getByRole('button',{name:'Test Monthly purchase'}));
  await screen.findByText(state==='pending'?'Waiting for Apple approval. No test access granted yet.':'Test purchase cancelled.');
  expect(mocks.send).not.toHaveBeenCalled();expect(mocks.native.sandboxFinish).not.toHaveBeenCalled();expect(screen.getByText('Server test plan: free')).toBeTruthy();
});
it('keeps receipt unfinished after server failure and retries through Restore',async()=>{
  await login();mocks.native.sandboxPurchase.mockResolvedValue({state:'purchased',receipt});mocks.send.mockRejectedValueOnce(Error('503'));
  fireEvent.click(screen.getByRole('button',{name:'Test Monthly purchase'}));await screen.findByText(/The Sandbox check did not finish/);
  expect(mocks.native.sandboxFinish).not.toHaveBeenCalled();mocks.native.sandboxRestore.mockResolvedValue({receipts:[receipt]});
  fireEvent.click(screen.getByRole('button',{name:'Restore Sandbox purchases'}));await screen.findByText(/Apple receipts verified and test access refreshed/);
  expect(mocks.native.sandboxFinish).toHaveBeenCalledOnce();
});
it('clears a failed password submission without storing it or changing the live session',async()=>{
  mocks.db.auth.signInWithPassword.mockResolvedValue({error:{message:'invalid'},data:{session:null}});
  await open();fireEvent.change(screen.getByLabelText('Test login email'),{target:{value:'tester@example.test'}});fireEvent.change(screen.getByLabelText('Test password'),{target:{value:'test-input-only'}});
  fireEvent.click(screen.getByRole('button',{name:'Sign in to Sandbox'}));await screen.findByText(/Check your separate CineGeek test email/);
  expect((screen.getByLabelText('Test password') as HTMLInputElement).value).toBe('');expect(localStorage.getItem('live-session')).toBe('unchanged');
  expect(mocks.db.rpc).not.toHaveBeenCalled();
});
it('permits the isolated app login while Apple receipt setup is pending, but keeps purchases and restore locked',async()=>{
  mocks.native.sandboxStatus.mockResolvedValue({configured:true,enabled:false,environment:'disabled',reason:'apple_receipt_unavailable'});
  await open();expect(mocks.native.sandboxProducts).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Test login email'),{target:{value:'tester@example.test'}});
  fireEvent.change(screen.getByLabelText('Test password'),{target:{value:'test-input-only'}});
  fireEvent.click(screen.getByRole('button',{name:'Sign in to Sandbox'}));await screen.findByText('Server test plan: free');
  expect(mocks.native.sandboxHistory).not.toHaveBeenCalled();expect(mocks.native.sandboxPurchase).not.toHaveBeenCalled();
  expect((screen.getByRole('button',{name:'Restore Sandbox purchases'}) as HTMLButtonElement).disabled).toBe(true);
  mocks.native.sandboxStatus.mockResolvedValue({configured:true,enabled:true,environment:'Sandbox'});
  expect(mocks.native.sandboxStatus).toHaveBeenCalledWith(undefined);
  fireEvent.click(screen.getByRole('button',{name:'Connect Apple Sandbox'}));
  await waitFor(()=>expect((screen.getByRole('button',{name:'Test Monthly purchase'}) as HTMLButtonElement).disabled).toBe(false));
  expect(mocks.native.sandboxStatus).toHaveBeenLastCalledWith({refresh:true});
});
it('allows app sign-in when product lookup fails without granting test access',async()=>{
  mocks.native.sandboxProducts.mockRejectedValue(Error('Apple unavailable'));
  await open();await screen.findByText(/Apple’s test products are unavailable/);
  expect((screen.getByLabelText('Test login email') as HTMLInputElement).disabled).toBe(false);
  expect(mocks.native.sandboxPurchase).not.toHaveBeenCalled();
});
