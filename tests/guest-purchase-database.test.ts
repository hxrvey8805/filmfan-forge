import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
import {beforeAll,afterAll,beforeEach,it,expect} from 'vitest';
import type {VerifiedSandboxPurchase} from '../supabase/functions/_shared/apple-purchase-verification';
import {companionReleaseFor} from '../supabase/functions/_shared/companion-provider';
import {beginQuestionAllowance} from '../supabase/functions/_shared/question-allowance';

const pg=new PGlite({extensions:{vector}});
const migration=(name:string)=>readFileSync(new URL(`../supabase/migrations/${name}.sql`,import.meta.url),'utf8');
const monthly='app.cinegeek.mobile.pro.monthly',annual='app.cinegeek.mobile.pro.annual',pack='app.cinegeek.mobile.test.questions5';
let user:string,now:number,counter=1000;
beforeAll(async()=>{
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY, is_anonymous boolean NOT NULL DEFAULT false); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;`);
  for(const name of ['20251212124452_183e3a1b-1ce7-4ad2-8dbb-70a84d83a492',
    '20251213142548_7e9c4478-2109-4f16-87b1-4f6a23b79ec3','20251220225804_a0e95db5-205f-42ba-afb7-2dd5f16412a4',
    '20251212113943_64b727ba-fc83-47eb-9a6c-12ef18c454a4','20251115180934_afff8406-1d21-440e-ba6b-35c0cc4852f5'])await pg.exec(migration(name));
  await pg.exec(migration('20251122155759_92f1d8ce-3bf2-4992-ba51-366d73fa76f8').split('-- Migration 2:')[0]);
  for(const name of ['20261013120000_companion_evidence_and_memory','20261015153000_caption_context_revision',
    '20261015195500_companion_answer_revision','20261106093000_quarantine_subtitle_editions','20261106163000_shared_cut_revision',
    '20261105170000_companion_sol_budget','20261113190000_companion_monthly_allowance',
    '20251114214139_cac7e901-0afa-4a2d-9233-df3d7be49a29','20251114215942_67f42c53-f7a7-40eb-9c4c-76f082338a1b',
    '20251126204536_add_pack_tier','20261112160000_smart_list_interpreter','20261113200000_pro_xp_collections',
    '20261114120000_companion_spending_safeguards','20261116100000_private_grant_tier_rollout'])await pg.exec(migration(name));
  await pg.exec(readFileSync(new URL('../supabase/release/apple-production.sql',import.meta.url),'utf8'));
  for(const name of ['20261125120000_companion_work_checkpoints','20261126160000_companion_diagnostics','20261126180000_private_companion_test_budget','20261126220000_ten_question_subscription_budget'])await pg.exec(migration(name));
  await pg.exec(readFileSync(new URL('../supabase/release/apple-review.sql',import.meta.url),'utf8'));
  for(const name of ['20261122120000_private_test_plan_grants','20261204120000_guest_purchase_restore','20261204121000_verified_sandbox_guest_access'])await pg.exec(migration(name));
  await pg.exec('UPDATE apple_review_policy SET enabled=true');
  expect((await pg.query<{enabled:boolean}>('SELECT enabled FROM apple_production_policy')).rows[0].enabled).toBe(false);
  expect((await pg.query<{enabled:boolean}>('SELECT enabled FROM companion_usage_policy')).rows[0].enabled).toBe(false);
  // EXCLUSIVELY inside this disposable PostgreSQL fixture. Never configure a
  // real policy, grant a real plan, call a provider or alter the beta cap.
  await pg.exec(`UPDATE companion_usage_policy SET enabled=true,question_limit_micro_usd=350000,user_month_limit_micro_usd=4000000;
    UPDATE apple_production_policy SET enabled=true;
    UPDATE companion_sol_budget SET limit_micro_usd=5000000;`);
});
afterAll(()=>pg.close());
beforeEach(async()=>{user=randomUUID();now=Date.now()-5000;await enrol(user);});
async function enrol(id:string){await pg.query('INSERT INTO auth.users(id) VALUES($1)',[id]);}
async function call<T=Record<string,unknown>>(name:string,args:unknown[]=[],role='service_role',owner=user){return pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[owner]);await tx.exec(`SET LOCAL ROLE ${role}`);
  return (await tx.query<{result:T}>(`SELECT ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) AS result`,args)).rows[0].result;
});}
function receipt(overrides:Partial<VerifiedSandboxPurchase['transaction']>={},status:number|null=1):VerifiedSandboxPurchase {
  const id=String(++counter);return {status,active:true,verifiedAt:now,transaction:{id,originalId:id,productId:monthly,
    accountToken:user,environment:'Production',purchasedAt:now-86400000,originalPurchasedAt:now-86400000,
    signedAt:now,expiresAt:now+86400000*40,revokedAt:null,upgraded:false,...overrides}};
}
const deliver=(r:VerifiedSandboxPurchase,event:string|null=null,owner=user)=>call('apple_production_deliver',[owner,JSON.stringify(r),event]);
const access=()=>call('get_cinegeek_access',[],'authenticated');
const allowance=()=>call('get_companion_allowance',[],'authenticated');
async function useIncluded(){await pg.query('INSERT INTO companion_usage_accounts(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user]);await pg.query(`INSERT INTO companion_question_requests(id,user_id,scope,source,period_start,period_end,status,attempt,lease_until,budget_month)
  SELECT $1,$2,'{}','monthly',w.period_start,w.period_end,'charged',$3,now(),CURRENT_DATE FROM active_companion_entitlement($2) e,
  LATERAL companion_month_window(e.anchor,now()) w`,[randomUUID(),user,randomUUID()]);}


it.each(['production','review'])('restores a lost %s guest purchase and reconciles renewals to its new owner',async mode=>{
  const prefix=`apple_${mode}`,environment=mode==='review'?'Sandbox':'Production';
  await pg.query('UPDATE auth.users SET is_anonymous=true WHERE id=$1',[user]);
  const original=user,target=randomUUID();await enrol(target);
  const r=receipt({environment});
  await call(`${prefix}_deliver`,[original,JSON.stringify(r),null]);
  expect((await access()).plan).toBe('monthly');
  const restored=await call(`${prefix}_restore_guest`,[target,JSON.stringify(r)]);
  expect(restored).toMatchObject({acknowledged:true,plan:'monthly'});
  expect((await access()).plan).toBe('free');
  expect(await call(`${prefix}_owner`,[r.transaction.originalId,original])).toBe(target);
  const renewed={...r,verifiedAt:now+20,transaction:{...r.transaction,id:String(++counter),signedAt:now+20,purchasedAt:now,expiresAt:now+86400000*50}};
  await call(`${prefix}_deliver`,[target,JSON.stringify(renewed),null]);
  expect((await call('get_cinegeek_access',[],'authenticated',target)).plan).toBe('monthly');
  await expect(call(`${prefix}_deliver`,[original,JSON.stringify(renewed),null])).rejects.toThrow('another account');
  const refund={...renewed,status:5,active:false,verifiedAt:now+40,transaction:{...renewed.transaction,signedAt:now+40,revokedAt:now}};
  await call(`${prefix}_deliver`,[target,JSON.stringify(refund),null]);
  expect((await call('get_cinegeek_access',[],'authenticated',target)).plan).toBe('free');
});
it.each(['production','review'])('never transfers a registered or deleted %s owner',async mode=>{
  const prefix=`apple_${mode}`,r=receipt({environment:mode==='review'?'Sandbox':'Production'}),other=randomUUID();await enrol(other);
  await call(`${prefix}_deliver`,[user,JSON.stringify(r),null]);
  expect(await call(`${prefix}_restore_guest`,[other,JSON.stringify(r)])).toMatchObject({acknowledged:false,error:'purchase_account_required'});
  await pg.query('DELETE FROM auth.users WHERE id=$1',[user]);
  expect(await call(`${prefix}_restore_guest`,[other,JSON.stringify(r)])).toMatchObject({acknowledged:false,error:'purchase_account_required'});
});
it.each(['production','review'])('rolls back %s transfer for invalid, stale or inactive proof',async mode=>{
  const prefix=`apple_${mode}`,r=receipt({environment:mode==='review'?'Sandbox':'Production'}),other=randomUUID();await enrol(other);
  await pg.query('UPDATE auth.users SET is_anonymous=true WHERE id=$1',[user]);
  await call(`${prefix}_deliver`,[user,JSON.stringify(r),null]);
  for(const bad of [
    {...r,active:false,status:5},
    {...r,verifiedAt:now-1},
    {...r,transaction:{...r.transaction,environment:'Xcode'}},
    {...r,transaction:{...r.transaction,accountToken:other}},
    {...r,transaction:{...r.transaction,expiresAt:0}},
  ])await expect(call(`${prefix}_restore_guest`,[other,JSON.stringify(bad)])).rejects.toThrow();
  expect(await call(`${prefix}_owner`,[r.transaction.originalId,user])).toBe(user);
  expect((await access()).plan).toBe('monthly');
  expect((await call('get_cinegeek_access',[],'authenticated',other)).plan).toBe('free');
});
it.each(['production','review'])('retains balances, collections and library when %s Pro moves',async mode=>{
  const prefix=`apple_${mode}`,r=receipt({environment:mode==='review'?'Sandbox':'Production'}),other=randomUUID();await enrol(other);
  await pg.query('UPDATE auth.users SET is_anonymous=true WHERE id=$1',[user]);
  await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) VALUES($1,'jedi','skin')",[user]);
  const before=(await pg.query('SELECT * FROM companion_usage_policy')).rows;
  await call(`${prefix}_deliver`,[user,JSON.stringify(r),null]);
  await call(`${prefix}_restore_guest`,[other,JSON.stringify(r)]);
  expect((await access()).unlockedSkins).toEqual(['jedi']);
  expect((await call('get_cinegeek_access',[],'authenticated',other)).unlockedSkins).toEqual([]);
  expect((await pg.query('SELECT * FROM companion_usage_policy')).rows).toEqual(before);
});
it.each(['anon','authenticated'])('denies %s direct ownership lookup and restore',async role=>{
  for(const mode of ['production','review']){
    await expect(call(`apple_${mode}_owner`,['123',user],role)).rejects.toThrow('permission');
    await expect(call(`apple_${mode}_restore_guest`,[user,JSON.stringify(receipt())],role)).rejects.toThrow('permission');
  }
});
it('allows verified Sandbox access without operator enrollment, keeping Production separate',async()=>{
  await pg.query('UPDATE auth.users SET is_anonymous=true WHERE id=$1',[user]);
  expect(await call('apple_review_can_deliver',[user])).toBe(true);
  const sandbox=receipt({environment:'Sandbox'});
  await call('apple_review_deliver',[user,JSON.stringify(sandbox),null]);
  expect((await access()).plan).toBe('monthly');
  expect((await pg.query('SELECT * FROM companion_pro_entitlements WHERE user_id=$1',[user])).rows).toHaveLength(0);
  await deliver(receipt({productId:annual}));
  expect((await access()).plan).toBe('annual');
  expect(await call('apple_review_can_deliver',[user])).toBe(false);
});
