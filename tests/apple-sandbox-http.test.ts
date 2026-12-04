import {describe, it, expect, vi} from 'vitest';
import {sandboxHttpHandler} from '../tools/apple-sandbox-http';

const post = (path = 'purchase', origin?: string) => new Request(`https://test.invalid/apple-sandbox/${path}`, {
  method: 'POST', headers: {'Content-Type': 'application/json', ...(origin ? {Origin: origin} : {})},
  body: JSON.stringify({signedTransactionInfo: 'test-receipt'}),
});
const setup = (options: Parameters<typeof sandboxHttpHandler>[1] = {}) => {
  const purchase = vi.fn(async (_req: Request) => new Response('{"acknowledged":true}', {status: 200}));
  const notification = vi.fn(async (_req: Request) => new Response('{"acknowledged":true}', {status: 200}));
  return {purchase, notification, handle: sandboxHttpHandler({purchase, notification}, options)};
};

describe('isolated Sandbox network boundary', () => {
  it('routes signed notifications separately from authenticated purchases', async () => {
    const {handle, purchase, notification} = setup();
    expect((await handle(post())).status).toBe(200);
    expect((await handle(post('notifications'))).status).toBe(200);
    expect(purchase).toHaveBeenCalledTimes(1); expect(notification).toHaveBeenCalledTimes(1);
  });
  it.each(['https://cinegeek.lovable.app', 'https://attacker.invalid', 'null', 'capacitor://localhost.attacker.invalid'])
    ('blocks %s before any receipt handling', async origin => {
      const {handle, purchase} = setup(); const response = await handle(post('purchase', origin));
      expect(response.status).toBe(403); expect(response.headers.has('access-control-allow-origin')).toBe(false);
      expect(purchase).not.toHaveBeenCalled();
    });
  it('allows only the exact Capacitor origin and never caches private receipts', async () => {
    const {handle} = setup(); const response = await handle(post('purchase', 'capacitor://localhost'));
    expect(response.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('allows a bounded native preflight without invoking the purchase handler', async () => {
    const {handle, purchase} = setup(); const response = await handle(new Request(post().url, {
      method: 'OPTIONS', headers: {Origin: 'capacitor://localhost',
        'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization, Content-Type'},
    }));
    expect(response.status).toBe(204); expect(purchase).not.toHaveBeenCalled();
  });
  it('does not expose an operator, account-enrolment or generic RPC route', async () => {
    const {handle, purchase, notification} = setup();
    for (const path of ['enrol', 'grant', 'reconcile', 'purchase/other']) expect((await handle(post(path))).status).toBe(404);
    expect(purchase).not.toHaveBeenCalled(); expect(notification).not.toHaveBeenCalled();
  });
  it('bounds rate per worker and resets after a minute', async () => {
    let now = 1000; const {handle, purchase} = setup({now: () => now});
    for (let i = 0; i < 60; i++) expect((await handle(post())).status).toBe(200);
    const limited = await handle(post()); expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60'); expect(purchase).toHaveBeenCalledTimes(60);
    now += 60000; expect((await handle(post())).status).toBe(200);
  });
  it('limits concurrent verification and keeps timed-out work in the limit until it stops', async () => {
    let release!: () => void; const pending = new Promise<void>(resolve => {release = resolve;});
    const {handle, purchase} = setup({timeoutMs: 10});
    purchase.mockImplementation(async () => {await pending; return new Response('{}');});
    const responses = await Promise.all(Array.from({length: 4}, () => handle(post())));
    expect(responses.every(r => r.status === 504)).toBe(true);
    expect((await handle(post())).status).toBe(429); expect(purchase).toHaveBeenCalledTimes(4);
    release(); await vi.waitFor(async () => expect((await handle(post())).status).toBe(200));
  });
  it('aborts the handler on deadline and returns no secrets', async () => {
    const {handle, purchase} = setup({timeoutMs: 10}); let signal: AbortSignal | undefined;
    purchase.mockImplementation(async req => {
      signal = req.signal;
      await new Promise(resolve => req.signal.addEventListener('abort', resolve, {once: true}));
      throw Error('secret bearer key receipt');
    });
    const response = await handle(post()); expect(response.status).toBe(504); expect(signal?.aborted).toBe(true);
    expect(await response.json()).toEqual({error: 'purchase_verification_pending'});
  });
  it('does not begin verification for an already cancelled request', async () => {
    const {handle, purchase} = setup(); const controller = new AbortController(); controller.abort();
    expect((await handle(new Request(post(), {signal: controller.signal}))).status).toBe(503);
    expect(purchase).not.toHaveBeenCalled();
  });
});
