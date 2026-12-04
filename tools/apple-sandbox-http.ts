export interface SandboxHttpHandlers {
  purchase(req: Request): Promise<Response>;
  notification(req: Request): Promise<Response>;
}

// This router is only packaged into the separate Sandbox project. It never
// creates a listener on import and exposes no operator/enrolment/grant route.
export function sandboxHttpHandler(handlers: SandboxHttpHandlers, options: {
  basePath?: string; timeoutMs?: number; now?: () => number;
} = {}) {
  const basePath = options.basePath ?? '/apple-sandbox';
  if (!/^\/[a-z][a-z0-9-]*$/.test(basePath)) throw Error('Invalid Sandbox route');
  const timeoutMs = options.timeoutMs ?? 25000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 25000) throw Error('Invalid deadline');
  const now = options.now ?? Date.now;
  // A bounded per-worker backstop, not a claim of global distributed limiting.
  const quotas = {purchase: {start: now(), count: 0}, notifications: {start: now(), count: 0}};
  let inFlight = 0;
  const json = (status: number, error: string) => new Response(JSON.stringify({error}), {
    status, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
  });
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    // Native Capacitor origin only. No wildcard CORS or production website.
    const allowedOrigin = origin === 'capacitor://localhost';
    const decorate = (response: Response) => {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      if (allowedOrigin) {
        headers.set('Access-Control-Allow-Origin', origin!);
        headers.set('Vary', 'Origin');
      }
      return new Response(response.body, {status: response.status, headers});
    };
    if (origin && !allowedOrigin) return decorate(json(403, 'origin_not_allowed'));
    const path = new URL(request.url).pathname;
    const kind = path === `${basePath}/purchase` ? 'purchase'
      : path === `${basePath}/notifications` ? 'notifications' : null;
    if (!kind) return decorate(json(404, 'not_found'));
    if (request.method === 'OPTIONS') {
      const requestedHeaders = (request.headers.get('access-control-request-headers') ?? '')
        .toLowerCase().split(',').map(h => h.trim()).filter(Boolean);
      if (!allowedOrigin || request.headers.get('access-control-request-method') !== 'POST'
        || requestedHeaders.some(h => !['authorization', 'content-type', 'apikey', 'x-client-info'].includes(h))) {
        return decorate(json(403, 'preflight_not_allowed'));
      }
      return decorate(new Response(null, {status: 204, headers: {
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
        'Access-Control-Max-Age': '600',
      }}));
    }
    if (request.method !== 'POST') return decorate(json(405, 'post_required'));
    const quota = quotas[kind];
    if (now() - quota.start >= 60000) {quota.start = now(); quota.count = 0;}
    if (++quota.count > 60 || inFlight >= 4) {
      const response = json(429, 'sandbox_busy'); response.headers.set('Retry-After', '60');
      return decorate(response);
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener('abort', abort, {once: true});
    if (request.signal.aborted) controller.abort();
    const scoped = new Request(request, {signal: controller.signal});
    let timer: ReturnType<typeof setTimeout> | undefined;
    inFlight++;
    // Keep the slot occupied until the underlying handler stops, even after a
    // timeout. Its abort guard prevents late verification from reaching writes.
    const work = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return kind === 'purchase' ? handlers.purchase(scoped) : handlers.notification(scoped);
    }).catch(() => json(503, 'purchase_verification_pending')).finally(() => {inFlight--;});
    const deadline = new Promise<Response>(resolve => {
      timer = setTimeout(() => {controller.abort(); resolve(json(504, 'purchase_verification_pending'));}, timeoutMs);
    });
    try {return decorate(await Promise.race([work, deadline]));}
    finally {clearTimeout(timer); request.signal.removeEventListener('abort', abort);}
  };
}
