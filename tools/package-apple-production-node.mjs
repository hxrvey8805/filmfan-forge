import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../',import.meta.url));
const ref='pginaazhujdtcjonxjrh';
const output=path.join(root,'.apple-production-build','node-service');
await mkdir(path.join(output,'apple-pki'),{recursive:true});
await build({entryPoints:[path.join(root,'tools/apple-production-node.ts')],outfile:path.join(output,'server.js'),
  bundle:true,platform:'node',format:'esm',target:'node22',packages:'external',sourcemap:false});
for(const file of ['AppleRootCA-G2.cer','AppleRootCA-G3.cer','provenance.txt']) {
  await copyFile(path.join(root,'tools/apple-pki',file),path.join(output,'apple-pki',file));
}
const lock=JSON.parse(await readFile(path.join(root,'package-lock.json'),'utf8'));
const dependencies=Object.fromEntries(['@apple/app-store-server-library','@supabase/supabase-js'].map(name=>[name,lock.packages[`node_modules/${name}`].version]));
await writeFile(path.join(output,'package.json'),JSON.stringify({name:'cinegeek-apple-production-server',private:true,version:'0.1.0',type:'module',
  engines:{node:'>=22 <23'},scripts:{start:'node server.js'},dependencies},null,2)+'\n');
await writeFile(path.join(output,'deployment.txt'),`Prepared only; no deployment or credentials included.
Node 22+, one always-available instance; npm ci --omit=dev --ignore-scripts; npm start.
Health /healthz. Notifications /apple-purchases/notifications. No operator HTTP route.
Production verification uses /apple-purchases only. The production sales flag remains independently controlled in SQL.
The optional review route /apple-review-purchases verifies Sandbox only, uses a separate
ledger. Ordinary TestFlight/App Review guests are supported only after verified Apple receipts.
Reuse the existing approved host and credentials; apply the reviewed guest-ledger migration first.
Environment names:
APPLE_PRODUCTION_VERIFICATION_ENABLED (false until approved)
APPLE_REVIEW_VERIFICATION_ENABLED (false until the separate review rollout is approved)
APPLE_PRODUCTION_PUBLIC_HTTP
APPLE_PRODUCTION_PROJECT_REF=${ref}
SUPABASE_URL=https://${ref}.supabase.co
SUPABASE_ANON_KEY
APPLE_BILLING_LEDGER_SECRET (only the scoped billing bridge; never a database service-role key)
APPLE_IAP_SIGNING_KEY_BASE64
APPLE_IAP_KEY_ID
APPLE_IAP_ISSUER_ID
Renewal recovery: startup and every minute, at most five lineages, durable DB cursor and worker lease.
Do not use the sleeping free Sandbox instance for production billing.
`);
console.log(JSON.stringify({projectRef:ref,runtime:'Node',output,secretsIncluded:false,deployed:false}));
