import {createServer} from 'node:http';
import {Buffer} from 'node:buffer';
import {pathToFileURL} from 'node:url';
import {createProductionPurchaseService, createReviewPurchaseService} from './apple-production-service.ts';
import {runProductionRecovery} from './apple-production-recovery.ts';
import {sandboxHttpHandler} from './apple-sandbox-http.ts';
import {appleNodeListener} from './apple-node-transport.ts';

// This entrypoint is only for the separately approved production billing host.
// No local or app import starts it; no environment autodetection/fallback exists.
export function startProductionPurchaseNode(env: NodeJS.ProcessEnv = process.env) {
  if (Number(process.versions.node.split('.')[0]) < 22 || 'Deno' in globalThis) throw Error('Node.js 22 or later required');
  const port = Number(env.PORT ?? '10000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const config = {enabled: env.APPLE_PRODUCTION_VERIFICATION_ENABLED === 'true',
    projectRef: env.APPLE_PRODUCTION_PROJECT_REF ?? '', supabaseUrl: env.SUPABASE_URL ?? '',
    publicKey: env.SUPABASE_ANON_KEY ?? '', ledgerSecret: env.APPLE_BILLING_LEDGER_SECRET ?? '',
    signingKey: Buffer.from(env.APPLE_IAP_SIGNING_KEY_BASE64 ?? '', 'base64').toString('utf8'),
    keyId: env.APPLE_IAP_KEY_ID ?? '', issuerId: env.APPLE_IAP_ISSUER_ID ?? '',
  };
  const service = createProductionPurchaseService(config);
  const reviewService = env.APPLE_REVIEW_VERIFICATION_ENABLED === 'true' ? createReviewPurchaseService(config) : null;
  const productionRoute = sandboxHttpHandler(service, {basePath: '/apple-purchases'});
  const reviewRoute = reviewService ? sandboxHttpHandler(reviewService, {basePath: '/apple-review-purchases'}) : null;
  const server = createServer({maxHeaderSize: 16384, requestTimeout: 30000, headersTimeout: 10000},
    appleNodeListener(request => new URL(request.url).pathname.startsWith('/apple-review-purchases/') && reviewRoute
      ? reviewRoute(request) : productionRoute(request), 'apple-purchases'));
  server.maxConnections = 32;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false, running = false;
  const recover = async () => {
    if (stopped || running) return;
    running = true;
    try {
      for (const [label, target] of [['renewal', service], ['review', reviewService]] as const) {
        if (!target) continue;
        try { console.info(`Apple ${label} recovery`, JSON.stringify(await runProductionRecovery(target))); }
        catch { console.error(`Apple ${label} recovery unavailable`); }
      }
    } finally {running = false;}
  };
  server.once('close', () => {stopped = true; clearInterval(timer);});
  server.listen(port, env.APPLE_PRODUCTION_PUBLIC_HTTP === 'true' ? '0.0.0.0' : '127.0.0.1', () => {
    // Requires a host that stays awake. Durable DB cursor/lease survives deploys
    // and restarts; failed Apple checks never grant or revoke access.
    timer = setInterval(() => {void recover();}, 60_000); timer.unref(); void recover();
  });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = startProductionPurchaseNode();
    const stop = () => {server.close(); server.closeIdleConnections();};
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
  } catch {console.error('Production billing configuration is disabled or incomplete'); process.exitCode = 1;}
}
