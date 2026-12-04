import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {Buffer} from 'node:buffer';
import {createIsolatedSandboxService} from './apple-sandbox-service.ts';
import {sandboxHttpHandler} from './apple-sandbox-http.ts';
import {startSandboxReconciliation} from './apple-sandbox-reconcile.ts';

// Node transport only: the existing authentication, Apple SDK, online OCSP,
// account allowlist and durable delivery code remain the same. No public
// listener is created on import. No production mode or operator route exists.
export {appleNodeListener as sandboxNodeListener} from './apple-node-transport.ts';
import {appleNodeListener as sandboxNodeListener} from './apple-node-transport.ts';

export function startSandboxNode(env: NodeJS.ProcessEnv = process.env) {
  if (Number(process.versions.node.split('.')[0]) < 22 || 'Deno' in globalThis) {
    throw Error('Apple Sandbox requires Node.js 22 or later');
  }
  const port = Number(env.PORT ?? '10000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid Sandbox port');
  // The local default is not exposed to the network. A deployment must opt in.
  const host = env.APPLE_SANDBOX_PUBLIC_HTTP === 'true' ? '0.0.0.0' : '127.0.0.1';
  const service = createIsolatedSandboxService({
    enabled: env.APPLE_SANDBOX_ENABLED === 'true',
    projectRef: env.APPLE_SANDBOX_PROJECT_REF ?? '', supabaseUrl: env.SUPABASE_URL ?? '',
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    signingKey: Buffer.from(env.APPLE_IAP_SIGNING_KEY_BASE64 ?? '', 'base64').toString('utf8'),
    keyId: env.APPLE_IAP_KEY_ID ?? '', issuerId: env.APPLE_IAP_ISSUER_ID ?? '',
  });
  const server = createServer({maxHeaderSize: 16384, requestTimeout: 30000, headersTimeout: 10000},
    sandboxNodeListener(sandboxHttpHandler(service)));
  server.maxConnections = 32;
  let stopRecovery: (() => void) | undefined;
  server.once('close', () => stopRecovery?.());
  server.listen(port, host, () => {
    console.info('CineGeek isolated Apple Sandbox listener ready');
    stopRecovery = startSandboxReconciliation(service.reconcileBatch, result => {
      // Only aggregate progress, never accounts, receipts or credentials.
      console.info('CineGeek Sandbox recovery', JSON.stringify(result));
    });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = startSandboxNode();
    const stop = () => { server.close(); server.closeIdleConnections(); };
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
  } catch {
    console.error('Apple Sandbox startup refused: check the isolated service configuration');
    process.exitCode = 1;
  }
}
