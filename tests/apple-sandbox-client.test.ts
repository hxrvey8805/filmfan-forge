import {describe, it, expect, vi} from 'vitest';
import {createSandboxClient, deliverSandboxReceipt, sendSandboxReceipt, SANDBOX_URL, type SandboxReceipt} from '../src/lib/apple-sandbox-client';
const account = {id:'00000000-0000-4000-8000-000000000001',token:'test-session-token'};
const receipt: SandboxReceipt = {id:'100',accountToken:account.id,environment:'Sandbox',signedTransactionInfo:'signed-test-receipt'};
const ack = {acknowledged:true,environment:'Sandbox',purchasesEnabled:false,transactionId:'100'};
function deps() {return {account:vi.fn(()=>account),send:vi.fn().mockResolvedValue(ack),finish:vi.fn().mockResolvedValue(undefined)};}
describe('isolated Sandbox receipt delivery',()=>{
  it('waits for durable server acknowledgement before finishing the original receipt',async()=>{
    const d=deps(); d.send.mockResolvedValue({...ack,transactionId:'101'});
    await deliverSandboxReceipt(receipt,d);
    expect(d.send).toHaveBeenCalledWith(receipt.signedTransactionInfo,account.token);
    expect(d.finish).toHaveBeenCalledWith('100',account.id);
    expect(d.send.mock.invocationCallOrder[0]).toBeLessThan(d.finish.mock.invocationCallOrder[0]);
  });
  it.each([null,{...ack,acknowledged:false},{...ack,environment:'Production'},{...ack,purchasesEnabled:true},{...ack,transactionId:''}])('does not finish an invalid acknowledgement %#',async response=>{
    const d=deps();d.send.mockResolvedValue(response);
    await expect(deliverSandboxReceipt(receipt,d)).rejects.toThrow();expect(d.finish).not.toHaveBeenCalled();
  });
  it.each([{...receipt,environment:'Xcode'},{...receipt,accountToken:'other'},{...receipt,id:'not-id'},{...receipt,signedTransactionInfo:''}])('rejects invalid native input %# before transmission',async input=>{
    const d=deps();await expect(deliverSandboxReceipt(input as SandboxReceipt,d)).rejects.toThrow();expect(d.send).not.toHaveBeenCalled();
  });
  it('does not finish after account changes during verification',async()=>{
    const d=deps();d.account.mockReturnValueOnce(account).mockReturnValue({...account,id:'other'});
    await expect(deliverSandboxReceipt(receipt,d)).rejects.toThrow();expect(d.finish).not.toHaveBeenCalled();
  });
  it('preserves unfinished delivery on network/server failure',async()=>{
    const d=deps();d.send.mockRejectedValue(Error('unavailable'));
    await expect(deliverSandboxReceipt(receipt,d)).rejects.toThrow();expect(d.finish).not.toHaveBeenCalled();
  });
  it('rejects production destinations and privileged keys',()=>{
    expect(()=>createSandboxClient('https://pginaazhujdtcjonxjrh.supabase.co','sb_publishable_test')).toThrow();
    expect(()=>createSandboxClient(SANDBOX_URL,'sb_secret_test')).toThrow();
  });
  it('sends only signed evidence to the pinned Sandbox route, never a client plan/account',async()=>{
    const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify(ack),{status:200}));vi.stubGlobal('fetch',fetch);
    try {
      await sendSandboxReceipt(receipt.signedTransactionInfo,account.token,'sb_publishable_test');
      const [url,init]=fetch.mock.calls[0];expect(url).toBe(`${SANDBOX_URL}/functions/v1/apple-sandbox/purchase`);
      expect(JSON.parse(init.body)).toEqual({signedTransactionInfo:receipt.signedTransactionInfo});
      expect(init.signal).toBeInstanceOf(AbortSignal);
      fetch.mockResolvedValue(new Response('{}',{status:503}));
      await expect(sendSandboxReceipt(receipt.signedTransactionInfo,account.token,'sb_publishable_test')).rejects.toThrow();
    } finally {vi.unstubAllGlobals();}
  });
});
