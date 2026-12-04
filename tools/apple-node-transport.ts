import {type RequestListener} from 'node:http';
import {Readable} from 'node:stream';
import {Buffer} from 'node:buffer';

export function appleNodeListener(handle: (request: Request) => Promise<Response>, service: 'apple-sandbox'|'apple-purchases' = 'apple-sandbox'): RequestListener {
  return (req, res) => {
    const abort = new AbortController();
    const cancelled = () => abort.abort();
    req.once('aborted', cancelled); res.once('close', cancelled);
    void (async () => {
      try {
        if (req.url === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
          res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify({service, ready: true}));
          return;
        }
        // Reject absolute request targets; never derive routing from Host or
        // Forwarded headers supplied by the caller.
        if (!req.url?.startsWith('/') || req.url.startsWith('//')) {
          res.writeHead(400, {'Cache-Control': 'no-store'}); res.end(); return;
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
        }
        const init: RequestInit & {duplex?: 'half'} = {method: req.method, headers, signal: abort.signal};
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          init.body = Readable.toWeb(req) as ReadableStream<Uint8Array>; init.duplex = 'half';
        }
        const response = await handle(new Request(`https://apple-sandbox.invalid${req.url}`, init));
        if (abort.signal.aborted || res.destroyed) return;
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        if (!res.destroyed && !res.headersSent) {
          res.writeHead(503, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
          res.end('{"error":"purchase_verification_pending"}');
        } else if (!res.destroyed) res.end();
      } finally {
        req.removeListener('aborted', cancelled); res.removeListener('close', cancelled);
        // Rejected requests need not retain unread bodies in memory.
        if (!req.destroyed) req.resume();
      }
    })();
  };
}

