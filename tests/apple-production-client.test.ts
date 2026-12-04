import {it,expect,vi} from 'vitest';
import {deliverProductionReceipt,readPurchaseConfiguration,type ProductionReceipt} from '../src/lib/apple-purchases';
const user='00000000-0000-4000-8000-000000000001';
const receipt:ProductionReceipt={id:'100',accountToken:user,environment:'Production',signedTransactionInfo:'signed-fixture'};
const fixture=()=>({account:vi.fn(async()=>({id:user,token:'session'})),send:vi.fn(async()=>({acknowledged:true,environment:'Production',transactionId:'101',plan:'monthly',purchasesEnabled:false})),finish:vi.fn(async()=>{})});
it('finishes the submitted receipt only after durable verification of its current lineage',async()=>{
  const d=fixture();await deliverProductionReceipt(receipt,d);expect(d.send).toHaveBeenCalledWith('signed-fixture','session');expect(d.finish).toHaveBeenCalledWith('100',user);
});
it.each(['Sandbox','Xcode'])('never sends a %s receipt into the live verifier',async environment=>{
  const d=fixture();await expect(deliverProductionReceipt({...receipt,environment} as ProductionReceipt,d)).rejects.toThrow('environment');expect(d.send).not.toHaveBeenCalled();
});
it('does not send another account’s receipt',async()=>{
  const d=fixture();await expect(deliverProductionReceipt({...receipt,accountToken:'other'},d)).rejects.toThrow('account');expect(d.send).not.toHaveBeenCalled();
});
it.each([{acknowledged:false},{environment:'Sandbox'},{transactionId:''},{plan:'admin'},{purchasesEnabled:undefined}])('does not finish an unconfirmed delivery %j',async patch=>{
  const d=fixture();const ack=await d.send();d.send.mockResolvedValue({...ack,...patch} as typeof ack);
  await expect(deliverProductionReceipt(receipt,d)).rejects.toThrow('pending');expect(d.finish).not.toHaveBeenCalled();
});
it('does not finish if the account changes while the server is verifying',async()=>{
  const d=fixture();d.account.mockResolvedValueOnce({id:user,token:'session'}).mockResolvedValue({id:'other',token:'different'});
  await expect(deliverProductionReceipt(receipt,d)).rejects.toThrow('pending');expect(d.finish).not.toHaveBeenCalled();
});
it('keeps an offline delivery unfinished for a restore retry',async()=>{
  const d=fixture();d.send.mockRejectedValue(Error('offline'));await expect(deliverProductionReceipt(receipt,d)).rejects.toThrow();expect(d.finish).not.toHaveBeenCalled();
});
it('fails closed for invalid configuration and accepts restore-only mode',()=>{
  for(const config of [null,{environment:'Sandbox',salesEnabled:true,restoreEnabled:true},{environment:'Production',salesEnabled:true,restoreEnabled:false}])expect(readPurchaseConfiguration(config)).toBeNull();
  expect(readPurchaseConfiguration({environment:'Production',salesEnabled:false,restoreEnabled:true})).toEqual({environment:'Production',salesEnabled:false,restoreEnabled:true});
});
