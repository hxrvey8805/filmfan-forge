import {createServer, type Server} from 'node:http';
import {afterEach, expect, it, vi} from 'vitest';
import {sandboxNodeListener, startSandboxNode} from '../tools/apple-sandbox-node';
import {sandboxHttpHandler} from '../tools/apple-sandbox-http';
const servers: Server[] = [];
afterEach(async () => { for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>(r => s.close(() => r())); } });
async function host(handle: (request: Request) => Promise<Response>) {
  const s = createServer(sandboxNodeListener(handle)); servers.push(s);
  await new Promise<void>((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  const address = s.address(); if (!address || typeof address === 'string') throw Error('No listener');
  return `http://127.0.0.1:${address.port}`;
}
it('preserves authenticated request bodies and exact native CORS over real HTTP', async () => {
  const purchase = vi.fn(async (req: Request) => {
    expect(req.headers.get('authorization')).toBe('Bearer test-only');
    expect(await req.json()).toEqual({signedTransactionInfo: 'test-receipt'});
    return Response.json({acknowledged: true});
  });
  const base = await host(sandboxHttpHandler({purchase, notification: purchase}));
  const response = await fetch(`${base}/apple-sandbox/purchase`, {method: 'POST',
    headers: {Authorization: 'Bearer test-only', Origin: 'capacitor://localhost', 'Content-Type': 'application/json'},
    body: JSON.stringify({signedTransactionInfo: 'test-receipt'})});
  expect(response.status).toBe(200); expect(response.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
  expect(response.headers.get('cache-control')).toBe('no-store'); expect(purchase).toHaveBeenCalledOnce();
});
it('serves liveness without invoking receipt verification and exposes no grant route', async () => {
  const work = vi.fn(async () => Response.json({}));
  const base = await host(sandboxHttpHandler({purchase: work, notification: work}));
  expect((await fetch(`${base}/healthz`)).status).toBe(200);
  expect((await fetch(`${base}/apple-sandbox/grant`, {method: 'POST', body: '{}'})).status).toBe(404);
  expect(work).not.toHaveBeenCalled();
});
it('keeps production website requests out of the isolated Node service', async () => {
  const work = vi.fn(async () => Response.json({}));
  const base = await host(sandboxHttpHandler({purchase: work, notification: work}));
  expect((await fetch(`${base}/apple-sandbox/purchase`, {method: 'POST', headers: {Origin: 'https://cinegeek.lovable.app'}, body: '{}'})).status).toBe(403);
  expect(work).not.toHaveBeenCalled();
});
it('propagates client cancellation before a pending handler can persist', async () => {
  let reached!: () => void; const started = new Promise<void>(r => { reached = r; });
  let stopped!: () => void; const cancelled = new Promise<void>(r => { stopped = r; });
  const base = await host(async req => {
    reached(); await new Promise<void>(r => req.signal.addEventListener('abort', () => { stopped(); r(); }, {once: true}));
    req.signal.throwIfAborted(); return Response.json({});
  });
  const controller = new AbortController();
  const request = fetch(`${base}/apple-sandbox/purchase`, {method: 'POST', body: '{}', signal: controller.signal}).catch(() => undefined);
  await started; controller.abort(); await cancelled; await request;
});
it('refuses startup with a production project or without the explicit test switch', () => {
  expect(() => startSandboxNode({})).toThrow();
  expect(() => startSandboxNode({APPLE_SANDBOX_ENABLED: 'true', APPLE_SANDBOX_PROJECT_REF: 'pginaazhujdtcjonxjrh', SUPABASE_URL: 'https://pginaazhujdtcjonxjrh.supabase.co'})).toThrow();
});
