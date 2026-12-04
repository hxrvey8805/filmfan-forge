import {sandboxNodeRelay} from './apple-sandbox-relay.ts';

// Only the isolated Apple test function uses this entrypoint. The existing
// client and Apple Sandbox webhook keep their URL; Node verifies every receipt.
let handler: (request: Request) => Promise<Response>;
try {
  handler = sandboxNodeRelay({
    enabled: Deno.env.get('APPLE_SANDBOX_ENABLED') === 'true',
    projectRef: Deno.env.get('APPLE_SANDBOX_PROJECT_REF') ?? '',
    supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
    nodeUrl: 'https://cinegeek-apple-sandbox.onrender.com/',
  });
} catch {
  handler = async () => Response.json({error: 'sandbox_not_configured'}, {
    status: 503, headers: {'Cache-Control': 'no-store'},
  });
}
Deno.serve(handler);
