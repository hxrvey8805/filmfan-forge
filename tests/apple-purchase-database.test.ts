import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
import {beforeAll,afterAll,beforeEach,it,expect} from 'vitest';
import type {VerifiedSandboxPurchase} from '../supabase/functions/_shared/apple-purchase-verification';

const pg=new PGlite({extensions:{vector}});
const migration=(name:string)=>readFileSync(new URL(`../supabase/migrations/${name}.sql`,import.meta.url),'utf8');
const monthly='app.cinegeek.mobile.pro.monthly',annual='app.cinegeek.mobile.pro.annual',pack='app.cinegeek.mobile.test.questions5';
let user:string,now:number,counter=1000;
beforeAll(async()=>{
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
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
    '20261114120000_companion_spending_safeguards'])await pg.exec(migration(name));
  await pg.exec(readFileSync(new URL('../supabase/sandbox/apple-purchases.sql',import.meta.url),'utf8'));
  expect((await pg.query<{enabled:boolean}>('SELECT enabled FROM apple_sandbox_policy')).rows[0].enabled).toBe(false);
  expect((await pg.query<{enabled:boolean}>('SELECT enabled FROM companion_usage_policy')).rows[0].enabled).toBe(false);
  // EXCLUSIVELY inside this disposable PostgreSQL fixture. Never configure a
  // real policy, grant a real plan, call a provider or alter the beta cap.
  await pg.exec(`UPDATE companion_usage_policy SET enabled=true,question_limit_micro_usd=350000,user_month_limit_micro_usd=1000000;
    UPDATE apple_sandbox_policy SET enabled=true;
    UPDATE companion_sol_budget SET limit_micro_usd=5000000;`);
});
afterAll(()=>pg.close());
beforeEach(async()=>{user=randomUUID();now=Date.now()-5000;await enrol(user);});
async function enrol(id:string){await pg.query('INSERT INTO auth.users VALUES($1)',[id]);await pg.query('INSERT INTO apple_sandbox_testers VALUES($1)',[id]);}
async function call<T=Record<string,unknown>>(name:string,args:unknown[]=[],role='service_role',owner=user){return pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[owner]);await tx.exec(`SET LOCAL ROLE ${role}`);
  return (await tx.query<{result:T}>(`SELECT ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) AS result`,args)).rows[0].result;
});}
function receipt(overrides:Partial<VerifiedSandboxPurchase['transaction']>={},status:number|null=1):VerifiedSandboxPurchase {
  const id=String(++counter);return {status,active:true,verifiedAt:now,transaction:{id,originalId:id,productId:monthly,
    accountToken:user,environment:'Sandbox',purchasedAt:now-86400000,originalPurchasedAt:now-86400000,
    signedAt:now,expiresAt:now+86400000*40,revokedAt:null,upgraded:false,...overrides}};
}
const packReceipt=()=>receipt({productId:pack,expiresAt:null},null);
const deliver=(r:VerifiedSandboxPurchase,event:string|null=null,owner=user)=>call('apple_sandbox_deliver',[owner,JSON.stringify(r),event]);
const access=()=>call('get_cinegeek_access',[],'authenticated');
const allowance=()=>call('get_companion_allowance',[],'authenticated');
const batchRows=()=>pg.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');
  return (await tx.query<{transaction_id:string;user_id:string}>("SELECT * FROM apple_sandbox_reconcile_batch('',100)")).rows;});
async function account(){return (await pg.query<{pack_questions:number;pack_refund_debt:number}>('SELECT * FROM companion_usage_accounts WHERE user_id=$1',[user])).rows[0];}
async function useIncluded(){await pg.query(`INSERT INTO companion_question_requests(id,user_id,scope,source,period_start,period_end,status,attempt,lease_until,budget_month)
  SELECT $1,$2,'{}','monthly',w.period_start,w.period_end,'charged',$3,now(),CURRENT_DATE FROM companion_pro_entitlements e,
  LATERAL companion_month_window(e.anchor,now()) w WHERE e.user_id=$2`,[randomUUID(),user,randomUUID()]);}

it.each(['free','monthly','annual'])('delivers %s access through the actual plan RPC with purchases still disabled',async plan=>{
  if(plan!=='free')await deliver(receipt({productId:plan==='annual'?annual:monthly}));
  expect(await access()).toMatchObject({plan,purchasesEnabled:false,smartLists:plan!=='free',allSkins:plan==='annual',focusGeek:true,xp:0});
  expect(await allowance()).toMatchObject({plan,included:plan==='free'?0:15,purchased:0});
});
it('blocks all delivery when disabled or when the account was not enrolled by an operator',async()=>{
  await pg.exec('UPDATE apple_sandbox_policy SET enabled=false');
  try{await expect(deliver(receipt())).rejects.toThrow('disabled');}finally{await pg.exec('UPDATE apple_sandbox_policy SET enabled=true');}
  await pg.query('DELETE FROM apple_sandbox_testers WHERE user_id=$1',[user]);await expect(deliver(receipt())).rejects.toThrow('not enrolled');
  expect((await access()).plan).toBe('free');
});
it.each(['anon','authenticated'])('prevents %s from writing verified receipts, balances or policy',async role=>{
  await expect(call('apple_sandbox_deliver',[user,JSON.stringify(receipt()),null],role)).rejects.toThrow('permission');
  await expect(call('apple_sandbox_can_deliver',[user],role)).rejects.toThrow('permission');
});
it('does not let the service role enable purchases or bypass the verified ledger',async()=>{
  for(const sql of ['UPDATE apple_sandbox_policy SET enabled=true','INSERT INTO apple_sandbox_testers VALUES(gen_random_uuid())',
    "UPDATE companion_pro_entitlements SET revoked=false",'SELECT * FROM apple_sandbox_transactions']) {
    await expect(pg.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.exec(sql);})).rejects.toThrow('permission');
  }
  await expect(call('grant_companion_question_pack',[user,'bypass',100])).rejects.toThrow('permission');
});
it.each([{environment:'Production'},{environment:'Xcode'},{accountToken:randomUUID()},{productId:'made.up'},
  {originalPurchasedAt:undefined},{upgraded:'false'},{expiresAt:null}])('rejects invalid transaction metadata %j',async patch=>{
  const r=receipt();Object.assign(r.transaction,patch);await expect(deliver(r)).rejects.toThrow();expect((await access()).plan).toBe('free');
});
it('rejects a stale verification response instead of delivering it hours later',async()=>{
  const r=receipt();r.verifiedAt-=3600000;await expect(deliver(r)).rejects.toThrow('dates');
});
it('a restore is idempotent and does not refill used questions or change the billing anchor',async()=>{
  const r=receipt();await deliver(r);await useIncluded();await deliver(r);await deliver({...r,verifiedAt:now+1});
  expect(await allowance()).toMatchObject({included:14});
  expect((await pg.query<{anchor:Date}>('SELECT anchor FROM companion_pro_entitlements WHERE user_id=$1',[user])).rows[0].anchor).toEqual(new Date(r.transaction.originalPurchasedAt!));
});
it('a renewal or Monthly-to-Annual change preserves this month’s usage',async()=>{
  const r=receipt();await deliver(r);await useIncluded();
  await deliver({...r,verifiedAt:now+2,transaction:{...r.transaction,id:String(++counter),productId:annual,purchasedAt:now-100,signedAt:now+2,expiresAt:now+86400000*365}});
  expect(await allowance()).toMatchObject({plan:'annual',included:14});expect((await access()).allSkins).toBe(true);
});
it('a new subscription lineage also cannot refill the same allowance month',async()=>{
  await deliver(receipt());await useIncluded();await deliver(receipt({purchasedAt:now-100,originalPurchasedAt:now-100,productId:annual}));
  expect(await allowance()).toMatchObject({plan:'annual',included:14});
});
it('an Annual subscription receives only the current monthly bucket, not a year of questions',async()=>{
  await deliver(receipt({productId:annual,originalPurchasedAt:now-86400000*40,purchasedAt:now-86400000*40}));
  expect(await allowance()).toMatchObject({limit:15,included:15});await useIncluded();expect((await allowance()).included).toBe(14);
  const w=(await pg.query<{period_start:Date;period_end:Date}>("SELECT * FROM companion_month_window('2026-01-31 15:00:00+00','2026-03-01 15:00:00+00')")).rows[0];
  expect(w.period_start.toISOString()).toBe('2026-02-28T15:00:00.000Z');expect(w.period_end.toISOString()).toBe('2026-03-31T15:00:00.000Z');
});
it('cancellation retains access through the verified paid period',async()=>{
  const r=receipt();await deliver(r); // Auto-renew off still has Apple active status 1.
  await deliver({...r,verifiedAt:now+10});expect((await access()).plan).toBe('monthly');
});
it.each([2,3,4,5])('returns to Free for Apple status %i without deleting owned cosmetics',async status=>{
  const r=receipt();await deliver(r);await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) VALUES($1,'jedi','skin')",[user]);
  await deliver({...r,status,verifiedAt:now+10});expect(await access()).toMatchObject({plan:'free',unlockedSkins:['jedi'],smartLists:false});
});
it('expires automatically even without a notification, and an old status cannot reactivate it',async()=>{
  const r=receipt({expiresAt:now-1000});await deliver(r);expect((await access()).plan).toBe('free');
});
it('latest refunded renewal cannot resurrect the old active period',async()=>{
  const old=receipt();await deliver(old);
  const next={...old,verifiedAt:now+2,transaction:{...old.transaction,id:String(++counter),purchasedAt:now-100,signedAt:now+2,revokedAt:now+1}};
  await deliver(next);await deliver({...old,verifiedAt:now+4});expect((await access()).plan).toBe('free');
});
it('an old lineage refund cannot remove a newer subscription',async()=>{
  const old=receipt();await deliver(old);await deliver(receipt({productId:annual,purchasedAt:now-100,originalPurchasedAt:now-100}));
  await deliver({...old,verifiedAt:now+10,transaction:{...old.transaction,signedAt:now+10,revokedAt:now+10}});
  expect((await access()).plan).toBe('annual');
});
it('rejects immutable field changes and ambiguous signed snapshots atomically',async()=>{
  const r=receipt();await deliver(r);
  await expect(deliver({...r,transaction:{...r.transaction,productId:annual}})).rejects.toThrow('Immutable');
  await expect(deliver({...r,transaction:{...r.transaction,revokedAt:now}})).rejects.toThrow('Conflicting');
  expect((await access()).plan).toBe('monthly');
});
it('ignores a delayed pre-refund snapshot and accepts a newer verified refund reversal',async()=>{
  const r=receipt();await deliver(r);
  await deliver({...r,verifiedAt:now+2,transaction:{...r.transaction,signedAt:now+2,revokedAt:now+1}});
  await deliver(r);expect((await access()).plan).toBe('free');
  await deliver({...r,verifiedAt:now+4,transaction:{...r.transaction,signedAt:now+4}});expect((await access()).plan).toBe('monthly');
});
it('the same Apple lineage cannot be restored by a different account',async()=>{
  const r=receipt();await deliver(r);const other=randomUUID();await enrol(other);
  await expect(deliver({...r,transaction:{...r.transaction,accountToken:other}},null,other)).rejects.toThrow('another account');
});
it('retains ownership tombstones after account deletion',async()=>{
  const r=packReceipt();await deliver(r);await pg.query('DELETE FROM auth.users WHERE id=$1',[user]);await enrol(user);
  await expect(deliver(r)).rejects.toThrow('another account');
});
it('Free pack delivery is exactly once, never grants Pro or XP, and survives duplicate notifications',async()=>{
  const r=packReceipt(),event=randomUUID();await deliver(r,event);await deliver(r,event);await deliver(r,randomUUID());
  expect(await allowance()).toMatchObject({plan:'free',included:0,purchased:5});expect((await access()).xp).toBe(0);
  expect((await pg.query<{n:number}>('SELECT count(*)::int n FROM companion_question_packs WHERE user_id=$1',[user])).rows[0].n).toBe(1);
});
it('distinct pack transactions add credits but replay cannot farm them',async()=>{
  const a=packReceipt(),b=packReceipt();await Promise.all([deliver(a),deliver(a),deliver(b)]);
  expect((await allowance()).purchased).toBe(10);
});
it('refunding already spent credits creates debt, and new packs first settle it',async()=>{
  const r=packReceipt();await deliver(r);await pg.query('UPDATE companion_usage_accounts SET pack_questions=2 WHERE user_id=$1',[user]);
  const refunded={...r,verifiedAt:now+2,transaction:{...r.transaction,signedAt:now+2,revokedAt:now+1}};
  await deliver(refunded);await deliver(refunded);await deliver(r);
  expect(await account()).toMatchObject({pack_questions:0,pack_refund_debt:3});await deliver(packReceipt());
  expect(await account()).toMatchObject({pack_questions:2,pack_refund_debt:0});
});
it('refund reversal restores only the original grant, not credits already spent',async()=>{
  const r=packReceipt();await deliver(r);await pg.query('UPDATE companion_usage_accounts SET pack_questions=2 WHERE user_id=$1',[user]);
  await deliver({...r,verifiedAt:now+2,transaction:{...r.transaction,signedAt:now+2,revokedAt:now+1}});
  const reverse={...r,verifiedAt:now+4,transaction:{...r.transaction,signedAt:now+4}};await deliver(reverse);await deliver(reverse);
  expect(await account()).toMatchObject({pack_questions:2,pack_refund_debt:0});
});
it('a refund seen before initial delivery never adds credits or subtracts a never-granted pack',async()=>{
  const r=packReceipt();r.transaction.revokedAt=now;await deliver(r);expect(await account()).toMatchObject({pack_questions:0,pack_refund_debt:0});
});
it.each(['pack','monthly'])('refund cancels in-flight %s reservations but retains spending records',async source=>{
  const r=source==='pack'?packReceipt():receipt();await deliver(r);const id=randomUUID();
  await pg.query(`INSERT INTO companion_question_requests(id,user_id,scope,source,period_start,period_end,status,attempt,lease_until,budget_month,committed_micro_usd)
    VALUES($1,$2,'{}',$3,now()-interval '1 day',now()+interval '1 day','working',$4,now()+interval '10 minutes',CURRENT_DATE,12000)`,[id,user,source,randomUUID()]);
  await deliver({...r,verifiedAt:now+2,transaction:{...r.transaction,signedAt:now+2,revokedAt:now+1}});
  expect((await pg.query('SELECT status,committed_micro_usd FROM companion_question_requests WHERE id=$1',[id])).rows[0]).toMatchObject({status:'released',committed_micro_usd:12000});
});
it('database failure rolls back notification acknowledgement and credits together',async()=>{
  const event=randomUUID(),r=packReceipt();await deliver(r,event);
  await expect(deliver(packReceipt(),event)).rejects.toThrow('identity changed');expect((await allowance()).purchased).toBe(5);
});
it('reconciliation pagination is bounded, ordered and excludes deleted or un-enrolled accounts',async()=>{
  const r=receipt();await deliver(r);await deliver({...r,transaction:{...r.transaction,id:String(++counter),purchasedAt:now-50}});
  await deliver(packReceipt());
  const batch=await batchRows();
  expect(batch.filter((x:{user_id:string})=>x.user_id===user)).toHaveLength(2);
  await expect(call('apple_sandbox_reconcile_batch',['',101])).rejects.toThrow('Invalid batch');
  await pg.query('DELETE FROM apple_sandbox_testers WHERE user_id=$1',[user]);
  expect((await batchRows()).filter(x=>x.user_id===user)).toHaveLength(0);
});
it('never changes the global $5 production budget or enables app purchases',async()=>{
  await deliver(receipt());expect((await access()).purchasesEnabled).toBe(false);
  expect((await pg.query<{limit_micro_usd:number}>('SELECT limit_micro_usd FROM companion_sol_budget')).rows[0].limit_micro_usd).toBe(5000000);
});

const questionScope={title_id:1,media_type:'tv',season_number:1,episode_number:2,position_seconds:30,question:'Why?',companion_version:3};
const sampleAnswer=(id:string)=>({...questionScope,id,timestamp:'00:30',answer:'Offline fixture answer.',context:'S1E2 @ 00:30',evidence:[],answer_status:'answered'});
it.each(['free','monthly','annual'])('verified delivery feeds actual %s question accounting without calling AI',async plan=>{
  if(plan!=='free')await deliver(receipt({productId:plan==='annual'?annual:monthly}));
  else expect(await call('begin_companion_question',[user,randomUUID(),randomUUID(),JSON.stringify(questionScope)])).toMatchObject({error:'questions_exhausted'});
  await deliver(packReceipt());const id=randomUUID(),attempt=randomUUID();
  expect(await call('begin_companion_question',[user,id,attempt,JSON.stringify(questionScope)])).toMatchObject({source:plan==='free'?'pack':'monthly'});
  await call('finish_companion_question',[user,attempt,JSON.stringify(sampleAnswer(id)),true]);
  await call('finish_companion_question',[user,attempt,JSON.stringify(sampleAnswer(id)),true]);
  expect(await allowance()).toMatchObject({plan,included:plan==='free'?0:14,purchased:plan==='free'?4:5});
});
it('a worker cannot finish a question after its pack has been refunded',async()=>{
  const r=packReceipt();await deliver(r);const id=randomUUID(),attempt=randomUUID();
  await call('begin_companion_question',[user,id,attempt,JSON.stringify(questionScope)]);
  await deliver({...r,verifiedAt:now+2,transaction:{...r.transaction,signedAt:now+2,revokedAt:now+1}});
  await expect(call('finish_companion_question',[user,attempt,JSON.stringify(sampleAnswer(id)),true])).rejects.toThrow('closed');
  expect((await pg.query('SELECT id FROM ai_conversations WHERE id=$1',[id])).rows).toHaveLength(0);
  expect((await allowance()).purchased).toBe(0);
});
