// @vitest-environment jsdom
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi,it,expect,beforeEach,afterEach} from 'vitest';
import PurchaseLab from '../src/pages/PurchaseLab';
const native=vi.hoisted(()=>({status:vi.fn(),products:vi.fn(),purchase:vi.fn(),restore:vi.fn(),history:vi.fn(),finish:vi.fn(),addListener:vi.fn()}));
vi.mock('../src/lib/storekit',()=>({nativePurchases:native}));
const account='00000000-0000-4000-8000-000000000001';
const t={id:'100',originalId:'100',productId:'app.cinegeek.mobile.test.questions5',accountToken:account,environment:'Xcode',
  purchasedAt:Date.now()-1000,signedAt:Date.now(),expiresAt:null,revokedAt:null,upgraded:false};
beforeEach(()=>{
  localStorage.clear();vi.resetAllMocks();
  native.status.mockResolvedValue({enabled:true,environment:'Xcode'});
  native.products.mockResolvedValue({products:[{id:t.productId,name:'Sample test pack',price:'£1.99'}]});
  native.history.mockResolvedValue({transactions:[]});native.restore.mockResolvedValue({transactions:[]});
  native.finish.mockResolvedValue(undefined);native.addListener.mockResolvedValue({remove:vi.fn()});
});
afterEach(cleanup);
async function open(){render(<MemoryRouter><PurchaseLab/></MemoryRouter>);await waitFor(()=>expect((screen.getByRole('button',{name:'Simulate purchase'}) as HTMLButtonElement).disabled).toBe(false));}
it('shows and delivers only a simulated pack, then restores it without duplication',async()=>{
  native.purchase.mockResolvedValue({state:'purchased',transaction:t});await open();
  fireEvent.click(screen.getByRole('button',{name:'Simulate purchase'}));
  await waitFor(()=>expect(native.finish).toHaveBeenCalledWith({id:'100',accountToken:account}));
  expect(screen.getByText(/5 test pack questions/)).toBeTruthy();
  native.restore.mockResolvedValue({transactions:[t]});fireEvent.click(screen.getByRole('button',{name:'Restore test purchases'}));
  await screen.findByText('Test purchases restored.');expect(screen.getByText(/5 test pack questions/)).toBeTruthy();
});
it.each(['pending','cancelled'])('does not grant or finish a %s purchase',async state=>{
  native.purchase.mockResolvedValue({state});await open();fireEvent.click(screen.getByRole('button',{name:'Simulate purchase'}));
  await screen.findByText(state==='pending'?'Awaiting test approval. No access granted yet.':'Test purchase cancelled.');
  expect(native.finish).not.toHaveBeenCalled();expect(screen.getByText(/0 test pack questions/)).toBeTruthy();
});
it('preserves delivery and recovers after an interrupted acknowledgement',async()=>{
  native.purchase.mockResolvedValue({state:'purchased',transaction:t});native.finish.mockRejectedValueOnce(Error('connection'));
  await open();fireEvent.click(screen.getByRole('button',{name:'Simulate purchase'}));
  await screen.findByText(/Restore to retry an interrupted delivery/);
  expect(screen.getByText(/5 test pack questions/)).toBeTruthy();
  native.restore.mockResolvedValue({transactions:[t]});fireEvent.click(screen.getByRole('button',{name:'Restore test purchases'}));
  await screen.findByText('Test purchases restored.');expect(screen.getByText(/5 test pack questions/)).toBeTruthy();
});
it('rejects a native response for another account',async()=>{
  native.purchase.mockResolvedValue({state:'purchased',transaction:{...t,accountToken:'00000000-0000-4000-8000-000000000002'}});
  await open();fireEvent.click(screen.getByRole('button',{name:'Simulate purchase'}));
  await screen.findByText(/Restore to retry an interrupted delivery/);expect(native.finish).not.toHaveBeenCalled();
  expect(screen.getByText(/0 test pack questions/)).toBeTruthy();
});
it('does not load products or buy when local StoreKit is unavailable',async()=>{
  native.status.mockResolvedValue({enabled:false,environment:'disabled'});
  render(<MemoryRouter><PurchaseLab/></MemoryRouter>);await screen.findByText(/Open the CineGeek StoreKit Lab scheme/);
  expect(native.products).not.toHaveBeenCalled();expect(native.purchase).not.toHaveBeenCalled();
  expect((screen.getByRole('button',{name:'Restore test purchases'}) as HTMLButtonElement).disabled).toBe(true);
});
