import {Buffer} from 'node:buffer';
import {createIsolatedSandboxService} from './apple-sandbox-service.ts';
import {sandboxHttpHandler} from './apple-sandbox-http.ts';

// Packaged ONLY into the separate Sandbox project, never the app's normal
// supabase/functions tree. No key or service credential is bundled in source.
const env = (name: string) => Deno.env.get(name) ?? '';
let handler: (request: Request) => Promise<Response>;
try {
  const service = createIsolatedSandboxService({
    enabled: env('APPLE_SANDBOX_ENABLED') === 'true',
    projectRef: env('APPLE_SANDBOX_PROJECT_REF'),
    supabaseUrl: env('SUPABASE_URL'), serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
    signingKey: Buffer.from(env('APPLE_IAP_SIGNING_KEY_BASE64'), 'base64').toString('utf8'),
    keyId: env('APPLE_IAP_KEY_ID'), issuerId: env('APPLE_IAP_ISSUER_ID'),
  });
  handler = sandboxHttpHandler(service);
} catch {
  // Never print config, keys or client receipts when a secret is missing.
  handler = async () => new Response('{"error":"sandbox_not_configured"}', {
    status: 503, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
  });
}
Deno.serve(handler);
