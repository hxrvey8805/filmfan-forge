import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
import {beforeAll,afterAll,beforeEach,it,expect} from 'vitest';
const pg=new PGlite({extensions:{vector}});
const migration=(name:string)=>readFileSync(new URL(`../supabase/migrations/${name}.sql`,import.meta.url),'utf8');
let user:string;
const migratedOwner='00000000-0000-4000-8000-000000000023';
beforeAll(async()=>{
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;`);
  for(const name of ['20251212124452_183e3a1b-1ce7-4ad2-8dbb-70a84d83a492',
    '20251213142548_7e9c4478-2109-4f16-87b1-4f6a23b79ec3','20251220225804_a0e95db5-205f-42ba-afb7-2dd5f16412a4',
    '20251212113943_64b727ba-fc83-47eb-9a6c-12ef18c454a4','20251115180934_afff8406-1d21-440e-ba6b-35c0cc4852f5']) await pg.exec(migration(name));
  await pg.exec(migration('20251122155759_92f1d8ce-3bf2-4992-ba51-366d73fa76f8').split('-- Migration 2:')[0]);
  // Exercise the actual live bridge -> full tier transition, preserving the
  // original private grant and wallet; no fake Apple receipt is inserted.
  await pg.query('INSERT INTO auth.users VALUES($1)',[migratedOwner]);
  await pg.query('INSERT INTO user_stats(user_id,coins) VALUES($1,147)',[migratedOwner]);
  await pg.exec(readFileSync(new URL('../docs/operations/private-monthly-beta.sql',import.meta.url),'utf8'));
  await pg.query("INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '1 day',now()+interval '29 days',false,'Existing owner test grant')",[migratedOwner]);

  for(const name of ['20261013120000_companion_evidence_and_memory','20261015153000_caption_context_revision',
    '20261015195500_companion_answer_revision','20261106093000_quarantine_subtitle_editions','20261106163000_shared_cut_revision',
    '20261105170000_companion_sol_budget','20261113190000_companion_monthly_allowance']) await pg.exec(migration(name));
  for(const name of ['20251114214139_cac7e901-0afa-4a2d-9233-df3d7be49a29','20251114215942_67f42c53-f7a7-40eb-9c4c-76f082338a1b',
    '20251126204536_add_pack_tier','20261112160000_smart_list_interpreter','20261113200000_pro_xp_collections',
    '20261114120000_companion_spending_safeguards','20261116100000_private_grant_tier_rollout','20261121150000_game_connection_recheck','20261121170000_daily_skin_rewards','20261122220000_six_card_pack_catalogue','20261124180000_pack_catalogue_v2','20261124190000_random_skin_redemption','20261127120000_xp_collection_strategy','20261129220000_focus_session_rewards'])await pg.exec(migration(name));
  await pg.exec(migration('20261204190000_actor_connect_open_paths'));
  await pg.exec(migration('20261204230000_actor_connect_replace_abandoned_game'));
});

afterAll(()=>pg.close());
beforeEach(async()=>{user=randomUUID();await pg.query('INSERT INTO auth.users VALUES($1)',[user]);});
async function call(name:string,args:unknown[]=[],role='authenticated',owner=user){return pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[owner]);await tx.exec(`SET LOCAL ROLE ${role}`);
  return (await tx.query<{result:any}>(`SELECT ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) AS result`,args)).rows[0].result;
});}
const access=()=>call('get_cinegeek_access');
async function pro(plan='monthly'){await pg.query(`INSERT INTO companion_pro_entitlements(user_id,plan,anchor,valid_until,verified_transaction_id) VALUES($1,$2,now()-interval '1 day',now()+interval '1 year',$3)`,[user,plan,randomUUID()]);}
async function wallet(xp=1000){await pg.query('INSERT INTO cinegeek_xp(user_id,available,lifetime) VALUES($1,$2,$2) ON CONFLICT(user_id) DO UPDATE SET available=$2,lifetime=$2',[user,xp]);}
async function pack(type='actor',person=123){const {rows}=await pg.query<{id:string}>('INSERT INTO user_packs(user_id,pack_type) VALUES($1,$2) RETURNING id',[user,type]);const id=rows[0].id,token=randomUUID();await call('claim_cinegeek_pack',[user,id,token],'service_role');await call('store_cinegeek_reveal',[user,id,token,JSON.stringify({id:person,name:'Person '+person,profile_path:'/test.jpg'})],'service_role');return id;}
async function card(id:number,type='actor',owner=user){await pg.query('INSERT INTO auth.users VALUES($1) ON CONFLICT DO NOTHING',[owner]);return (await pg.query<{id:string}>("INSERT INTO user_collection(user_id,person_id,person_name,person_type,profile_path) VALUES($1,$2,'Person',$3,'') RETURNING id",[owner,id,type])).rows[0].id;}
async function win(id=randomUUID()){
 await call('start_cinegeek_game',[id,1,2]);const token=randomUUID(),proof=[{type:'actor',id:1},{type:'movie',id:3},{type:'actor',id:2}];
 await call('claim_cinegeek_win',[user,id,JSON.stringify(proof),token],'service_role');
 return {id,token,result:await call('finish_cinegeek_win',[user,id,token,true],'service_role')};
}
it.each(['free','monthly','annual'])('enforces %s without enabling payments or granting questions for XP',async plan=>{
 if(plan!=='free')await pro(plan);await wallet();const a=await access();
 expect(a).toMatchObject({plan,purchasesEnabled:false,focusGeek:true,smartLists:plan!=='free',allSkins:plan==='annual',xp:1000,xpDailyCap:225,gamesRemaining:plan==='free'?1:null});
 await expect(call('redeem_cinegeek_xp',[randomUUID(),'questions:5'])).rejects.toThrow('XP cannot buy');
 expect((await access()).xp).toBe(1000);
});
it('revoked and expired subscriptions return to default Free without deleting skins',async()=>{
 await pro();await wallet(2000);const unlocked=await call('redeem_cinegeek_xp',[randomUUID(),'skin:random']);
 await pg.query('UPDATE companion_pro_entitlements SET revoked=true WHERE user_id=$1',[user]);
 expect(await access()).toMatchObject({plan:'free',smartLists:false,unlockedSkins:[unlocked.skin]});
 await pg.query("UPDATE companion_pro_entitlements SET revoked=false,anchor=now()-interval '2 days',valid_until=now()-interval '1 day' WHERE user_id=$1",[user]);
 expect((await access()).plan).toBe('free');
});
it('redemption retries charge once and cannot redeem for another user',async()=>{
 await wallet();const id=randomUUID();const a=await call('redeem_cinegeek_xp',[id,'pack:actor']);
 expect(await call('redeem_cinegeek_xp',[id,'pack:actor'])).toEqual(a);expect((await access()).xp).toBe(850);expect((await access()).lifetimeXp).toBe(1000);
 await expect(call('redeem_cinegeek_xp',[id,'pack:director'])).rejects.toThrow();
 await expect(call('redeem_cinegeek_xp',[id,'pack:actor'],'authenticated',randomUUID())).rejects.toThrow();
});
it.each(['free','annual'])('%s cannot spend XP on a skin',async plan=>{if(plan==='annual')await pro(plan);await wallet(2000);await expect(call('redeem_cinegeek_xp',[randomUUID(),'skin:random'])).rejects.toThrow();});
it('insufficient XP leaves both inventory and balance unchanged',async()=>{await wallet(149);await expect(call('redeem_cinegeek_xp',[randomUUID(),'pack:actor'])).rejects.toThrow('Not enough');expect((await access()).xp).toBe(149);});
it('Free gets one game start per UTC day even after abandon; a retry does not consume twice',async()=>{
 const id=randomUUID();await call('start_cinegeek_game',[id,1,2]);await call('start_cinegeek_game',[id,1,2]);expect((await access()).gamesRemaining).toBe(0);
 await call('end_cinegeek_game',[id]);await expect(call('start_cinegeek_game',[randomUUID(),1,2])).rejects.toThrow('free game');
 await pg.query("UPDATE cinegeek_games SET started_at=now()-interval '1 day' WHERE id=$1",[id]);expect((await access()).gamesRemaining).toBe(1);
});
it('a new Pro round ends only that account’s abandoned playing round and keeps retries idempotent',async()=>{
 await pro();const first=randomUUID(),next=randomUUID(),other=randomUUID(),otherGame=randomUUID();
 await pg.query('INSERT INTO auth.users VALUES($1)',[other]);
 await call('start_cinegeek_game',[otherGame,3,4],'authenticated',other);
 await call('start_cinegeek_game',[first,1,2]);
 const started=await call('start_cinegeek_game',[next,5,6]);
 expect(started.status).toBe('playing');
 expect(await call('start_cinegeek_game',[next,5,6])).toEqual(started);
 expect((await pg.query('SELECT status,awarded FROM cinegeek_games WHERE id=$1',[first])).rows[0]).toEqual({status:'lost',awarded:0});
 expect(await call('cinegeek_game_access',[user,first],'service_role')).toBe(false);
 expect((await call('claim_cinegeek_win',[user,first,'[1,2,3]',randomUUID()],'service_role')).status).toBe('lost');
 expect((await pg.query('SELECT status FROM cinegeek_games WHERE id=$1',[otherGame])).rows[0].status).toBe('playing');
 expect((await access()).xp).toBe(0);
});
it('a refused Free start or invalid pair leaves the existing round intact',async()=>{
 const first=randomUUID();await call('start_cinegeek_game',[first,1,2]);
 await expect(call('start_cinegeek_game',[randomUUID(),3,4])).rejects.toThrow('free game');
 expect((await pg.query('SELECT status FROM cinegeek_games WHERE id=$1',[first])).rows[0].status).toBe('playing');
 await pro();await expect(call('start_cinegeek_game',[randomUUID(),3,3])).rejects.toThrow();
 expect((await pg.query('SELECT status FROM cinegeek_games WHERE id=$1',[first])).rows[0].status).toBe('playing');
});
it('starting another round preserves an already submitted result and its single reward',async()=>{
 await pro();const first=randomUUID(),token=randomUUID();await call('start_cinegeek_game',[first,1,2]);
 await call('claim_cinegeek_win',[user,first,'[1,2,3]',token],'service_role');
 await call('start_cinegeek_game',[randomUUID(),3,4]);
 expect((await pg.query('SELECT status FROM cinegeek_games WHERE id=$1',[first])).rows[0].status).toBe('verifying');
 expect(await call('finish_cinegeek_win',[user,first,token,true],'service_role')).toEqual({won:true,xp:75});
 expect(await call('finish_cinegeek_win',[user,first,token,true],'service_role')).toEqual({won:true,xp:75});
 expect((await access()).xp).toBe(75);
});
it('a new round cannot reuse another account’s game ID or expose the active-game override anonymously',async()=>{
 await pro();const first=randomUUID(),other=randomUUID();await call('start_cinegeek_game',[first,1,2]);
 await pg.query('INSERT INTO auth.users VALUES($1)',[other]);
 await expect(call('start_cinegeek_game',[first,1,2],'authenticated',other)).rejects.toThrow('Game already used');
 await expect(call('start_cinegeek_game',[randomUUID(),3,4],'anon')).rejects.toThrow('permission');
 expect((await pg.query('SELECT status FROM cinegeek_games WHERE id=$1',[first])).rows[0].status).toBe('playing');
});
it.each(['monthly','annual'])('%s wins are verified, idempotent, capped and earn only one daily spin',async plan=>{
 await pro(plan);const first=await win();expect(first.result).toEqual({won:true,xp:75});
 expect(await call('finish_cinegeek_win',[user,first.id,first.token,true],'service_role')).toEqual(first.result);
 await win();await win();expect((await win()).result.xp).toBe(0);expect(await access()).toMatchObject({xp:225,xpToday:225,spinAvailable:true});
 const prize=await call('spin_cinegeek_reward');expect(await call('spin_cinegeek_reward')).toEqual(prize);expect((await access()).spinAvailable).toBe(false);expect((await access()).xpToday).toBeLessThanOrEqual(225);
});
it('Free cannot spin or self-report a rewarded win',async()=>{await win();await expect(call('spin_cinegeek_reward')).rejects.toThrow();await expect(call('finish_cinegeek_win',[user,randomUUID(),randomUUID(),true])).rejects.toThrow('permission');});
it('late and forged paths cannot claim rewards; submitted proof cannot change',async()=>{
 await pro();const id=randomUUID();await call('start_cinegeek_game',[id,1,2]);await pg.query("UPDATE cinegeek_games SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);
 await expect(call('claim_cinegeek_win',[user,id,'[1,2,3]',randomUUID()],'service_role')).rejects.toThrow('ended');
 const next=randomUUID(),token=randomUUID();await call('start_cinegeek_game',[next,1,2]);await call('claim_cinegeek_win',[user,next,'[1,2,3]',token],'service_role');
 await expect(call('claim_cinegeek_win',[user,next,'[2,3,4]',randomUUID()],'service_role')).rejects.toThrow('cannot change');
 expect(await call('finish_cinegeek_win',[user,next,token,false],'service_role')).toEqual({won:false,xp:0});expect((await access()).xp).toBe(0);
});

it('accepts more than ten connections without extending the deadline or paying twice',async()=>{
 await pro();const id=randomUUID(),token=randomUUID();
 const proof=JSON.stringify(Array.from({length:33},(_,i)=>({type:i%2===0?'actor':'movie',id:i+1})));
 const started=await call('start_cinegeek_game',[id,1,33]);
 await expect(call('claim_cinegeek_win',[user,id,proof,token])).rejects.toThrow('permission');
 const claimed=await call('claim_cinegeek_win',[user,id,proof,token],'service_role');
 expect(claimed.proof).toHaveLength(33);expect(claimed.expires_at).toBe(started.expires_at);
 expect(await call('finish_cinegeek_win',[user,id,token,true],'service_role')).toEqual({won:true,xp:75});
 expect(await call('finish_cinegeek_win',[user,id,token,true],'service_role')).toEqual({won:true,xp:75});
 expect((await access()).xp).toBe(75);
 const late=randomUUID();await call('start_cinegeek_game',[late,1,33]);
 await pg.query("UPDATE cinegeek_games SET expires_at=now()-interval '1 second' WHERE id=$1",[late]);
 await expect(call('claim_cinegeek_win',[user,late,proof,randomUUID()],'service_role')).rejects.toThrow('ended');
});
it('a reveal stays fixed on retries and does not add a card before acceptance',async()=>{
 const id=await pack(),token=randomUUID();expect((await call('claim_cinegeek_pack',[user,id,token],'service_role')).person.id).toBe(123);
 expect((await call('store_cinegeek_reveal',[user,id,token,JSON.stringify({id:999,name:'Other'})],'service_role')).person.id).toBe(123);
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(0);
 await call('decide_cinegeek_pack',[id,true]);await call('decide_cinegeek_pack',[id,true]);
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(1);
 await expect(call('decide_cinegeek_pack',[id,false])).rejects.toThrow('already decided');
});
it('six actors and six directors are independent caps; replacement is atomic with no refund',async()=>{
 await wallet();let old='';for(let i=1;i<=6;i++){old=await card(i);await card(10+i,'director');}
 const id=await pack('actor',123);await expect(call('decide_cinegeek_pack',[id,true])).rejects.toThrow('six');
 await call('decide_cinegeek_pack_v2',[id,true,old,450]);expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(12);expect((await access()).xp).toBe(550);
});
it('skipping gives no refund and consumes the pack; duplicate acceptance is refused',async()=>{
 await wallet(1000);await card(123);const id=await pack();await expect(call('decide_cinegeek_pack',[id,true])).rejects.toThrow('already in');
 await call('decide_cinegeek_pack',[id,false]);await expect(call('claim_cinegeek_pack',[user,id,randomUUID()],'service_role')).rejects.toThrow('unavailable');expect((await access()).xp).toBe(1000);
});
it('replacement cannot delete another user’s card or the other collection',async()=>{
 const other=await card(99,'actor',randomUUID()),director=await card(100,'director');const id=await pack();
 await expect(call('decide_cinegeek_pack',[id,true,other])).rejects.toThrow('own cards');await expect(call('decide_cinegeek_pack',[id,true,director])).rejects.toThrow('own cards');
 expect((await pg.query('SELECT * FROM user_collection WHERE id=ANY($1::uuid[])',[[other,director]])).rows).toHaveLength(2);
});
it('two keep requests cannot make a seventh card',async()=>{
 for(let i=1;i<=5;i++)await card(i);const a=await pack('actor',98),b=await pack('actor',99);
 const results=await Promise.allSettled([call('decide_cinegeek_pack',[a,true]),call('decide_cinegeek_pack',[b,true])]);
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(6);
});
it('browser clients cannot mint balances, cards, packs or bypass server validation',async()=>{
 for(const table of ['cinegeek_xp','cinegeek_xp_events','cinegeek_unlocks','cinegeek_games','user_stats','user_collection','user_packs']){
   const {rows}=await pg.query<{allowed:boolean}>("SELECT has_table_privilege('authenticated',$1,'INSERT,UPDATE,DELETE') allowed",[table]);expect(rows[0].allowed).toBe(false);
 }
 for(const fn of ['finish_cinegeek_win(uuid,uuid,uuid,boolean)','claim_cinegeek_pack(uuid,uuid,uuid)','store_cinegeek_pack_pick(uuid,uuid,uuid,jsonb)','store_cinegeek_reveal(uuid,uuid,uuid,jsonb)'])expect((await pg.query<{allowed:boolean}>("SELECT has_function_privilege('authenticated',$1,'EXECUTE') allowed",[fn])).rows[0].allowed).toBe(false);
});
it('Smart Lists refuse Free even when a cached interpretation exists; both paid plans can reserve',async()=>{
 const hash='a'.repeat(64);expect(await call('reserve_smart_list_interpretation',[user,hash,randomUUID()],'service_role')).toEqual({status:'pro_required'});
 await pro();expect(await call('reserve_smart_list_interpretation',[user,hash,randomUUID()],'service_role')).toEqual({status:'reserved'});
 await pg.query(`UPDATE smart_list_interpretations SET result='{"kind":"clarify","reason":"vague"}' WHERE user_id=$1`,[user]);
 await pg.query('UPDATE companion_pro_entitlements SET revoked=true WHERE user_id=$1',[user]);expect(await call('reserve_smart_list_interpretation',[user,hash,randomUUID()],'service_role')).toEqual({status:'pro_required'});
 await pg.query("UPDATE companion_pro_entitlements SET revoked=false,plan='annual' WHERE user_id=$1",[user]);expect((await call('reserve_smart_list_interpretation',[user,hash,randomUUID()],'service_role')).status).toBe('cached');
});


it('keeps explicit private Monthly access separate from verified Apple purchases',async()=>{
 await pg.query("INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '1 day',now()+interval '1 month',false,'Owner test')",[user]);
 expect(await access()).toMatchObject({plan:'monthly',purchasesEnabled:false,smartLists:true,allSkins:false});
 expect((await pg.query('SELECT * FROM companion_pro_entitlements WHERE user_id=$1',[user])).rows).toHaveLength(0);
 await pg.exec('UPDATE companion_usage_policy SET enabled=true,question_limit_micro_usd=350000,user_month_limit_micro_usd=3000000');
 try {
  expect(await call('get_companion_allowance')).toMatchObject({plan:'monthly',limit:15,included:15,purchased:0});
  const request=randomUUID(),attempt=randomUUID();
  expect(await call('begin_companion_question',[user,request,attempt,{}],'service_role')).toMatchObject({mode:'monthly',source:'monthly'});
  expect(await call('get_companion_allowance')).toMatchObject({included:14});
  await call('end_companion_question_attempt',[user,request,attempt,false],'service_role');
  expect(await call('get_companion_allowance')).toMatchObject({included:15});
 } finally {await pg.exec('UPDATE companion_usage_policy SET enabled=false');}
});
it('private grants expire and revoke without giving public Free accounts access',async()=>{
 await pg.query("INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '2 days',now()-interval '1 day',false,'Expired test')",[user]);
 expect((await access()).plan).toBe('free');
 await pg.query("UPDATE cinegeek_private_monthly_grants SET expires_at=now()+interval '1 month',revoked=true WHERE user_id=$1",[user]);
 expect((await access()).plan).toBe('free');
 await expect(call('active_companion_entitlement',[user])).rejects.toThrow('permission');
 await expect(pg.transaction(async tx=>{await tx.exec('SET LOCAL ROLE authenticated');await tx.exec("UPDATE cinegeek_private_monthly_grants SET revoked=false");})).rejects.toThrow('permission');
});
it('a paid Annual grant takes priority and its revocation does not restore a private test grant',async()=>{
 await pg.query("INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '1 day',now()+interval '1 month',false,'Owner test')",[user]);
 await pro('annual');expect((await access()).plan).toBe('annual');
 await pg.query('UPDATE companion_pro_entitlements SET revoked=true WHERE user_id=$1',[user]);
 expect((await access()).plan).toBe('free');
});

it('migrates the existing owner bridge without resetting its dates, funds or identity',async()=>{
 const a=await call('get_cinegeek_access',[],'authenticated',migratedOwner);
 expect(a).toMatchObject({userId:migratedOwner,plan:'monthly',purchasesEnabled:false,xp:147,lifetimeXp:147});
 const grant=(await pg.query('SELECT * FROM cinegeek_private_monthly_grants WHERE user_id=$1',[migratedOwner])).rows[0];
 expect(new Date(a.expiresAt).getTime()).toBe(new Date(grant.expires_at as string).getTime());
 expect((await pg.query('SELECT coins FROM user_stats WHERE user_id=$1',[migratedOwner])).rows[0].coins).toBe(147);
 expect((await pg.query('SELECT * FROM companion_pro_entitlements WHERE user_id=$1',[migratedOwner])).rows).toHaveLength(0);
 await expect(pg.exec(readFileSync(new URL('../docs/operations/retire-private-monthly-beta.sql',import.meta.url),'utf8'))).rejects.toThrow('Full or unexpected access RPCs');
});

it('cannot resume a private recap after the grant was revoked',async()=>{
 await pg.query("INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '1 day',now()+interval '1 month',false,'Owner test')",[user]);
 await pg.exec('UPDATE companion_usage_policy SET enabled=true,question_limit_micro_usd=350000,user_month_limit_micro_usd=3000000');
 try {
  const request=randomUUID(),attempt=randomUUID();
  await call('begin_companion_question',[user,request,attempt,{}],'service_role');
  await call('end_companion_question_attempt',[user,request,attempt,true],'service_role');
  await pg.query('UPDATE cinegeek_private_monthly_grants SET revoked=true WHERE user_id=$1',[user]);
  expect(await call('begin_companion_question',[user,request,randomUUID(),{}],'service_role')).toMatchObject({error:'questions_exhausted'});
  expect((await pg.query('SELECT status FROM companion_question_requests WHERE id=$1',[request])).rows[0].status).toBe('released');
 } finally {await pg.exec('UPDATE companion_usage_policy SET enabled=false');}
});

it('an unrelated Free account has no question allowance after activation',async()=>{
 await pg.exec('UPDATE companion_usage_policy SET enabled=true,question_limit_micro_usd=350000,user_month_limit_micro_usd=3000000');
 try {expect(await call('get_companion_allowance')).toMatchObject({plan:'free',included:0,purchased:0,limit:0});}
 finally {await pg.exec('UPDATE companion_usage_policy SET enabled=false');}
});

it('runs the exact rollback-only production smoke script without changing data or money',async()=>{
 const before=JSON.stringify((await pg.query('SELECT to_jsonb(b) budget FROM companion_sol_budget b')).rows);
 const grants=JSON.stringify((await pg.query('SELECT * FROM cinegeek_private_monthly_grants ORDER BY user_id')).rows);
 await pg.query("SELECT set_config('cinegeek.rollout_user',$1,false)",[migratedOwner]);
 await pg.exec(readFileSync(new URL('../docs/operations/check-live-tiers-rollback.sql',import.meta.url),'utf8'));
 expect(JSON.stringify((await pg.query('SELECT to_jsonb(b) budget FROM companion_sol_budget b')).rows)).toBe(before);
 expect(JSON.stringify((await pg.query('SELECT * FROM cinegeek_private_monthly_grants ORDER BY user_id')).rows)).toBe(grants);
 expect((await pg.query("SELECT count(*)::integer n FROM companion_pro_entitlements WHERE verified_transaction_id LIKE 'ROLLBACK_ONLY_%'")).rows[0].n).toBe(0);
});

it('activates the proposed private policy without funding or raising the global budget',async()=>{
 // Match the existing funded live beta; the base migration deliberately starts at zero.
 await pg.exec("UPDATE companion_sol_budget SET limit_micro_usd=5000000,enabled=false WHERE id='sol-beta'");
 const budget=(await pg.query('SELECT limit_micro_usd,committed_micro_usd FROM companion_sol_budget')).rows;
 await pg.exec(readFileSync(new URL('../docs/operations/activate-live-tiers.sql',import.meta.url),'utf8'));
 expect((await pg.query('SELECT limit_micro_usd,committed_micro_usd FROM companion_sol_budget')).rows).toEqual(budget);
 expect((await pg.query('SELECT enabled,question_limit_micro_usd,user_month_limit_micro_usd,question_call_limit,user_day_limit_micro_usd FROM companion_usage_policy')).rows[0])
  .toMatchObject({enabled:true,question_limit_micro_usd:350000,user_month_limit_micro_usd:3000000,question_call_limit:64,user_day_limit_micro_usd:null});
});
it('rechecks an old on-time rejection once, awards once, and preserves the frozen proof and deadline',async()=>{
 await pro();const id=randomUUID(),token=randomUUID(),proof=JSON.stringify([{type:'actor',id:1},{type:'movie',id:10},{type:'actor',id:3},{type:'movie',id:10},{type:'actor',id:2}]);
 await call('start_cinegeek_game',[id,1,2]);
 await pg.query("UPDATE cinegeek_games SET status='lost',proof=$2::jsonb,started_at=now()-interval '10 minutes',submitted_at=now()-interval '9 minutes',expires_at=now()-interval '8 minutes',verification_version=1 WHERE id=$1",[id,proof]);
 expect((await call('claim_cinegeek_win',[user,id,proof,token],'service_role')).status).toBe('verifying');
 await expect(call('claim_cinegeek_win',[user,id,proof,randomUUID()],'service_role')).rejects.toThrow('Checking');
 expect(await call('finish_cinegeek_win',[user,id,token,true],'service_role')).toEqual({won:true,xp:75});
 expect((await call('claim_cinegeek_win',[user,id,proof,randomUUID()],'service_role')).status).toBe('won');
 expect(await call('finish_cinegeek_win',[user,id,token,true],'service_role')).toEqual({won:true,xp:75});
 expect((await access()).xp).toBe(75);
 await expect(call('claim_cinegeek_win',[user,id,'[1,2,3]',randomUUID()],'service_role')).rejects.toThrow('cannot change');
});
it.each(['late','missing','current'])('does not reopen a %s rejection',async scenario=>{
 const id=randomUUID(),proof='[1,2,3]';await call('start_cinegeek_game',[id,1,2]);
 await pg.query("UPDATE cinegeek_games SET status='lost',proof=$2::jsonb,submitted_at=CASE WHEN $3='missing' THEN NULL WHEN $3='late' THEN expires_at+interval '1 second' ELSE now() END,verification_version=CASE WHEN $3='current' THEN 2 ELSE 1 END WHERE id=$1",[id,proof,scenario]);
 expect((await call('claim_cinegeek_win',[user,id,proof,randomUUID()],'service_role')).status).toBe('lost');
 expect((await access()).xp).toBe(0);
});

// Use PostgreSQL's own seeded random source to exercise real prize branches.
async function seededSpin(kind:'skin'|'xp'|'actor'|'director') {
 const ranges={xp:[0,.5],actor:[.5,.7],director:[.7,.9],skin:[.9,1]};
 const [lo,hi]=ranges[kind];let seed=0;
 for(let i=0;i<100;i++){
  seed=i/100;await pg.query('SELECT setseed($1)',[seed]);
  const n=(await pg.query<{n:number}>('SELECT random() n')).rows[0].n;
  if(n>=lo&&n<hi){await pg.query('SELECT setseed($1)',[seed]);return call('spin_cinegeek_reward_v2');}
 }
 throw new Error('No deterministic seed for prize branch');
}
const skinKeys=['breaking','stranger','trek','matrix','jurassic','jedi','chucky','karate','mha','peaky','spider','hogwarts','thrones','pulp','social','squid','dune','scar','gladiator','wolf'];
it('skin prize adds only an unowned skin and retries cannot reroll or duplicate it',async()=>{
 await pro();await win();
 await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) SELECT $1,unnest($2::text[]),'skin'",[user,skinKeys.filter(k=>k!=='spider')]);
 const before=await access();const prize=await seededSpin('skin');
 expect(prize).toMatchObject({kind:'skin',skin:'spider'});
 expect((await access()).unlockedSkins).toContain('spider');expect((await access()).xp).toBe(before.xp);
 expect(await call('spin_cinegeek_reward_v2')).toEqual(prize);
 // Both RPC generations share the same daily receipt and cannot award twice.
 expect(await call('spin_cinegeek_reward')).toEqual(prize);
 expect((await pg.query("SELECT * FROM cinegeek_xp_events WHERE user_id=$1 AND kind='daily_spin'",[user])).rows).toHaveLength(1);
 expect((await access()).unlockedSkins).toHaveLength(skinKeys.length);
});
it.each(['annual','monthly'])('%s with every skin available receives a badge in the cosmetic slot',async plan=>{
 await pro(plan);await win();
 if(plan==='monthly')await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) SELECT $1,unnest($2::text[]),'skin'",[user,skinKeys]);
 const prize=await seededSpin('skin');expect(prize.kind).toBe('badge');expect((await access()).badges).toContain(prize.badge);
 if(plan==='annual')expect((await access()).unlockedSkins).toEqual([]);
});
it.each(['xp','actor','director'] as const)('keeps the %s prize and daily XP cap',async kind=>{
 await pro();await win();await win();await win();const prize=await seededSpin(kind);
 if(kind==='xp')expect(prize).toMatchObject({kind:'xp',xp:0});
 else expect(prize).toMatchObject({kind:'pack',packType:kind});
 expect((await access()).xpToday).toBe(225);expect((await access()).spinAvailable).toBe(false);
});
it('legacy first spin and concurrent v2 requests retrieve the same prize',async()=>{
 await pro();await win();const old=await call('spin_cinegeek_reward');
 const result=await Promise.all([call('spin_cinegeek_reward_v2'),call('spin_cinegeek_reward_v2')]);
 expect(result).toEqual([old,old]);
 expect((await pg.query("SELECT * FROM cinegeek_xp_events WHERE user_id=$1 AND kind='daily_spin'",[user])).rows).toHaveLength(1);
});
it('new spin requires an eligible Pro win and cannot be invoked anonymously',async()=>{
 await expect(call('spin_cinegeek_reward_v2')).rejects.toThrow('Pro benefit');
 await pro();await expect(call('spin_cinegeek_reward_v2')).rejects.toThrow('first game');
 await expect(call('spin_cinegeek_reward_v2',[],'anon')).rejects.toThrow('permission');
 expect((await access()).unlockedSkins).toEqual([]);
});

// A draw is saved before fetching the public profile. Neither expiry nor retry rerolls it.
it('persists the chosen name through an expired lease, rejects a substituted reveal and keeps its category',async()=>{
 const id=(await pg.query<{id:string}>("INSERT INTO user_packs(user_id,pack_type) VALUES($1,'actor') RETURNING id",[user])).rows[0].id;
 const token=randomUUID(),pick={name:'Emma Stone',packType:'actor',rarity:'star',version:'cinegeek-cast-1'};
 await call('claim_cinegeek_pack',[user,id,token],'service_role');
 await expect(call('store_cinegeek_pack_pick',[user,id,randomUUID(),JSON.stringify(pick)],'service_role')).rejects.toThrow('expired');
 expect(await call('store_cinegeek_pack_pick',[user,id,token,JSON.stringify(pick)],'service_role')).toEqual(pick);
 expect(await call('store_cinegeek_pack_pick',[user,id,token,JSON.stringify({...pick,name:'Tom Hanks',rarity:'icon'})],'service_role')).toEqual(pick);
 await pg.query("UPDATE user_packs SET reveal_until=now()-interval '1 second' WHERE id=$1",[id]);
 const retry=randomUUID();expect((await call('claim_cinegeek_pack',[user,id,retry],'service_role')).pick).toEqual(pick);
 const person={id:54693,name:pick.name,rarity:pick.rarity,catalogue_version:pick.version,profile_path:null};
 await expect(call('store_cinegeek_reveal',[user,id,retry,JSON.stringify({...person,name:'Someone else'})],'service_role')).rejects.toThrow('saved draw');
 await expect(call('store_cinegeek_reveal',[user,id,retry,JSON.stringify({...person,rarity:'icon'})],'service_role')).rejects.toThrow('saved draw');
 await call('store_cinegeek_reveal',[user,id,retry,JSON.stringify(person)],'service_role');
 await call('decide_cinegeek_pack',[id,true]);
 expect((await pg.query('SELECT person_name,card_rarity,catalogue_version FROM user_collection WHERE user_id=$1',[user])).rows).toEqual([{person_name:'Emma Stone',card_rarity:'star',catalogue_version:'cinegeek-cast-1'}]);
});
it('the table guard itself permits the sixth but refuses the seventh in either collection',async()=>{
 for(const type of ['actor','director']){
   const offset=type==='actor'?0:100;
   for(let i=1;i<=6;i++)await card(offset+i,type);
   await expect(card(offset+7,type)).rejects.toThrow('Collection limit');
 }
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(12);
});


it.each(['discovery','featured','star','icon'])('accepts and keeps a v2 %s draw for each pack type',async rarity=>{
 for(const type of ['actor','director']){
  const id=(await pg.query<{id:string}>('INSERT INTO user_packs(user_id,pack_type) VALUES($1,$2) RETURNING id',[user,type])).rows[0].id;
  const token=randomUUID(),pick={name:'Verified '+type,packType:type,rarity,version:'cinegeek-cast-2'};
  await call('claim_cinegeek_pack',[user,id,token],'service_role');
  expect(await call('store_cinegeek_pack_pick',[user,id,token,JSON.stringify(pick)],'service_role')).toEqual(pick);
  await call('store_cinegeek_reveal',[user,id,token,JSON.stringify({id:type==='actor'?101:102,name:pick.name,rarity,catalogue_version:pick.version})],'service_role');
  await call('decide_cinegeek_pack',[id,true]);
 }
 expect((await pg.query('SELECT card_rarity,catalogue_version FROM user_collection WHERE user_id=$1',[user])).rows)
  .toEqual(Array(2).fill({card_rarity:rarity,catalogue_version:'cinegeek-cast-2'}));
});
it.each([
 ['cinegeek-cast-1','discovery'],['cinegeek-cast-1','featured'],['cinegeek-cast-2','established'],['unknown','icon'],[null,'icon'],['cinegeek-cast-2',null]
])('rejects mismatched catalogue %s / rarity %s before saving',async(version,rarity)=>{
 const id=(await pg.query<{id:string}>("INSERT INTO user_packs(user_id,pack_type) VALUES($1,'actor') RETURNING id",[user])).rows[0].id;
 const token=randomUUID();await call('claim_cinegeek_pack',[user,id,token],'service_role');
 await expect(call('store_cinegeek_pack_pick',[user,id,token,JSON.stringify({name:'Actor',packType:'actor',rarity,version})],'service_role')).rejects.toThrow('Invalid pack draw');
 expect((await pg.query('SELECT reveal_pick FROM user_packs WHERE id=$1',[id])).rows[0].reveal_pick).toBeNull();
});
it('can reapply v2 schema without rewriting collected cards or outstanding v1 draws',async()=>{
 const id=(await pg.query<{id:string}>("INSERT INTO user_packs(user_id,pack_type) VALUES($1,'actor') RETURNING id",[user])).rows[0].id;
 const token=randomUUID(),pick={name:'Florence Pugh',packType:'actor',rarity:'established',version:'cinegeek-cast-1'};
 await call('claim_cinegeek_pack',[user,id,token],'service_role');
 await call('store_cinegeek_pack_pick',[user,id,token,JSON.stringify(pick)],'service_role');
 await card(77);
 await pg.query("UPDATE user_collection SET card_rarity='established',catalogue_version='cinegeek-cast-1' WHERE user_id=$1",[user]);
 const cards=(await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows;
 const packs=(await pg.query('SELECT * FROM user_packs WHERE user_id=$1',[user])).rows;
 await pg.exec(migration('20261124180000_pack_catalogue_v2'));
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toEqual(cards);
 expect((await pg.query('SELECT * FROM user_packs WHERE user_id=$1',[user])).rows).toEqual(packs);
});


it('blocks fresh requests for a specific skin without spending XP or unlocking it',async()=>{
 await pro();await wallet(3000);
 await expect(call('redeem_cinegeek_xp',[randomUUID(),'skin:jedi'])).rejects.toThrow('only be unlocked at random');
 expect((await access()).xp).toBe(3000);expect((await access()).unlockedSkins).toEqual([]);
});
it('random skin purchases exhaust only the unowned pool and never include Arcade or duplicates',async()=>{
 await pro();await wallet(15000);const received:string[]=[];
 for(let i=0;i<skinKeys.length;i++){
  const request=randomUUID(),receipt=await call('redeem_cinegeek_xp',[request,'skin:random']);
  expect(receipt).toMatchObject({item:'skin:random',xpBalance:15000-(i+1)*750});
  expect(await call('redeem_cinegeek_xp',[request,'skin:random'])).toEqual(receipt);
  received.push(receipt.skin);
 }
 expect([...received].sort()).toEqual([...skinKeys].sort());
 expect(new Set(received).size).toBe(skinKeys.length);
 expect((await access()).xp).toBe(0);
 await expect(call('redeem_cinegeek_xp',[randomUUID(),'skin:random'])).rejects.toThrow('Every skin');
 expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE user_id=$1',[user])).rows).toHaveLength(20);
});
it('does not charge for insufficient XP and excludes skins already won from the spinner',async()=>{
 await pro();await wallet(749);
 await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) SELECT $1,unnest($2::text[]),'skin'",[user,skinKeys.filter(k=>k!=='jedi')]);
 const request=randomUUID();
 await expect(call('redeem_cinegeek_xp',[request,'skin:random'])).rejects.toThrow('Not enough XP');
 expect((await access()).xp).toBe(749);
 expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE id=$1',[request])).rows).toHaveLength(0);
 await wallet(750);
 const result=await call('redeem_cinegeek_xp',[request,'skin:random']);
 expect(result).toMatchObject({skin:'jedi',xpBalance:0});
 await pg.query('UPDATE companion_pro_entitlements SET revoked=true WHERE user_id=$1',[user]);
 // A receipt lookup after expiry only returns the original result; it grants nothing again.
 expect(await call('redeem_cinegeek_xp',[request,'skin:random'])).toEqual(result);
 expect((await access()).unlockedSkins).toHaveLength(20);
});
it('serializes two requests for the final missing skin and charges exactly once',async()=>{
 await pro();await wallet(3000);
 await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) SELECT $1,unnest($2::text[]),'skin'",[user,skinKeys.filter(k=>k!=='spider')]);
 const results=await Promise.allSettled([call('redeem_cinegeek_xp',[randomUUID(),'skin:random']),call('redeem_cinegeek_xp',[randomUUID(),'skin:random'])]);
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 expect((await access()).xp).toBe(2250);
 expect((await access()).unlockedSkins).toHaveLength(20);
});
it('preserves completed old direct-skin receipts without allowing a fresh direct-skin unlock',async()=>{
 await pro();await wallet(500);const request=randomUUID(),details={item:'skin:jedi',packId:null};
 await pg.query("INSERT INTO cinegeek_unlocks(user_id,item,kind) VALUES($1,'jedi','skin')",[user]);
 await pg.query("INSERT INTO cinegeek_xp_events(id,user_id,kind,amount,details) VALUES($1,$2,'redeem',-1500,$3::jsonb)",[request,user,JSON.stringify(details)]);
 expect(await call('redeem_cinegeek_xp',[request,'skin:jedi'])).toEqual(details);
 expect((await access()).xp).toBe(500);
 expect((await access()).unlockedSkins).toEqual(['jedi']);
 await expect(call('redeem_cinegeek_xp',[request,'skin:random'])).rejects.toThrow('already used');
 const stranger=randomUUID();await pg.query('INSERT INTO auth.users VALUES($1)',[stranger]);
 await expect(call('redeem_cinegeek_xp',[request,'skin:jedi'],'authenticated',stranger)).rejects.toThrow('already used');
});

it('passes the exact rollback-only release verification script without retaining fixture users',async()=>{
 const before=(await pg.query<{n:number}>('SELECT count(*)::int n FROM auth.users')).rows[0].n;
 await pg.exec(readFileSync(new URL('../docs/operations/packs-skin-live-checks.sql',import.meta.url),'utf8'));
 expect((await pg.query<{n:number}>('SELECT count(*)::int n FROM auth.users')).rows[0].n).toBe(before);
});

async function fullShelf(type='actor') {const ids:string[]=[];for(let i=1;i<=6;i++)ids.push(await card(i,type));return ids;}
it.each(['actor','director'])('charges exactly 450 XP for a full %s shelf, once per pack',async type=>{
 await wallet(450);const cards=await fullShelf(type),id=await pack(type,99);
 const receipt=await call('decide_cinegeek_pack_v2',[id,true,cards[0],450]);
 expect(receipt).toEqual({decision:'kept',replacementXp:450});
 expect(await call('decide_cinegeek_pack_v2',[id,true,cards[0],450])).toEqual(receipt);
 expect(await access()).toMatchObject({xp:0,lifetimeXp:450,purchasesEnabled:false});
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(6);
 expect((await pg.query('SELECT * FROM user_collection WHERE id=$1',[cards[0]])).rows).toHaveLength(0);
 expect((await pg.query('SELECT amount FROM cinegeek_xp_events WHERE user_id=$1',[user])).rows).toEqual([{amount:-450}]);
});
it('insufficient replacement XP preserves the full shelf and pending reveal, which can later be kept',async()=>{
 await wallet(449);const cards=await fullShelf(),id=await pack('actor',99);
 const before=(await pg.query('SELECT * FROM user_collection WHERE user_id=$1 ORDER BY id',[user])).rows;
 await expect(call('decide_cinegeek_pack_v2',[id,true,cards[0],450])).rejects.toThrow('need 450 XP');
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1 ORDER BY id',[user])).rows).toEqual(before);
 expect((await pg.query('SELECT is_opened,revealed_person FROM user_packs WHERE id=$1',[id])).rows[0]).toMatchObject({is_opened:false,revealed_person:{id:99}});
 expect((await access()).xp).toBe(449);expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE user_id=$1',[user])).rows).toHaveLength(0);
 await wallet(450);await call('decide_cinegeek_pack_v2',[id,true,cards[0],450]);expect((await access()).xp).toBe(0);
});
it('refuses early replacement, old-client free swaps, and incorrect or missing cost consent',async()=>{
 await wallet(1000);const first=await card(1),id=await pack('actor',99);
 await expect(call('decide_cinegeek_pack_v2',[id,true,first,450])).rejects.toThrow('all six');
 for(let i=2;i<=6;i++)await card(i);
 for(const cost of [0,449,451,null])await expect(call('decide_cinegeek_pack_v2',[id,true,first,cost])).rejects.toThrow('confirm the 450');
 await expect(call('decide_cinegeek_pack',[id,true,first])).rejects.toThrow('confirm the 450');
 expect((await access()).xp).toBe(1000);
 await call('decide_cinegeek_pack_v2',[id,false,null,0]);expect((await access()).xp).toBe(1000);
});
it('rejects cross-account, cross-shelf and duplicate replacement attempts without charging',async()=>{
 await wallet(1000);const own=await fullShelf(),director=await card(77,'director'),foreign=await card(88,'actor',randomUUID());
 const id=await pack('actor',99);
 for(const target of [director,foreign])await expect(call('decide_cinegeek_pack_v2',[id,true,target,450])).rejects.toThrow('own cards');
 const duplicate=await pack('actor',1);await expect(call('decide_cinegeek_pack_v2',[duplicate,true,own[0],450])).rejects.toThrow('already in');
 const stranger=randomUUID();await pg.query('INSERT INTO auth.users VALUES($1)',[stranger]);
 await expect(call('decide_cinegeek_pack_v2',[id,true,own[0],450],'authenticated',stranger)).rejects.toThrow('Reveal');
 expect((await access()).xp).toBe(1000);
});
it('two paid replacements with only 450 XP cannot overspend or lose the second card',async()=>{
 await wallet(450);const cards=await fullShelf(),a=await pack('actor',98),b=await pack('actor',99);
 const results=await Promise.allSettled([call('decide_cinegeek_pack_v2',[a,true,cards[0],450]),call('decide_cinegeek_pack_v2',[b,true,cards[1],450])]);
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect((await access()).xp).toBe(0);
 expect((await pg.query('SELECT * FROM user_collection WHERE user_id=$1',[user])).rows).toHaveLength(6);
 expect((await pg.query('SELECT * FROM user_packs WHERE user_id=$1 AND is_opened',[user])).rows).toHaveLength(1);
 expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE user_id=$1',[user])).rows).toHaveLength(1);
});
it('rolls back XP, deletion and receipt if the incoming card cannot be inserted',async()=>{
 await wallet(450);const cards=await fullShelf(),id=await pack('actor',99);
 await pg.query("UPDATE user_packs SET revealed_person=revealed_person-'name' WHERE id=$1",[id]);
 await expect(call('decide_cinegeek_pack_v2',[id,true,cards[0],450])).rejects.toThrow();
 expect((await access()).xp).toBe(450);
 expect((await pg.query('SELECT * FROM user_collection WHERE id=$1',[cards[0]])).rows).toHaveLength(1);
 expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE user_id=$1',[user])).rows).toHaveLength(0);
 expect((await pg.query('SELECT is_opened FROM user_packs WHERE id=$1',[id])).rows[0].is_opened).toBe(false);
});
it('honours historical free swap and 1500 XP skin receipts without charging or refunding them',async()=>{
 await wallet(700);const id=await pack(),old=randomUUID(),request=randomUUID();
 await pg.query("UPDATE user_packs SET is_opened=true,decision='kept',replaced_card_id=$2 WHERE id=$1",[id,old]);
 expect(await call('decide_cinegeek_pack',[id,true,old])).toEqual({decision:'kept'});
 const receipt={item:'skin:random',skin:'jedi',xpBalance:700};
 await pg.query("INSERT INTO cinegeek_xp_events(id,user_id,kind,amount,details) VALUES($1,$2,'redeem',-1500,$3)",[request,user,JSON.stringify(receipt)]);
 expect(await call('redeem_cinegeek_xp',[request,'skin:random'])).toEqual(receipt);expect((await access()).xp).toBe(700);
});
it('denies actual client removal and update attempts, plus unauthenticated replacement RPCs',async()=>{
 const id=await card(1);
 for(const sql of ['DELETE FROM user_collection WHERE id=$1',"UPDATE user_collection SET person_name='Changed' WHERE id=$1"])
  await expect(pg.transaction(async tx=>{await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[user]);await tx.exec('SET LOCAL ROLE authenticated');await tx.query(sql,[id]);})).rejects.toThrow('permission');
 for(const role of ['anon','service_role'])await expect(call('decide_cinegeek_pack_v2',[randomUUID(),true,id,450],role)).rejects.toThrow('permission');
});

async function focus(minutes:number|null=90,title=98,media='movie',season=0,episode=0,id=randomUUID()){
 return call('start_cinegeek_focus',[user,id,media,title,season,episode,minutes],'service_role');
}
async function ageFocus(id:string,seconds:number){await pg.query("UPDATE cinegeek_focus_sessions SET started_at=clock_timestamp()-make_interval(secs=>$2) WHERE id=$1",[id,seconds]);}
it.each([90,95,110])('a 90-minute Focus session ended after %s minutes awards exactly 90 XP once',async minutes=>{
 const s=await focus();await ageFocus(s.id,minutes*60);
 expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({status:'completed',awarded:90});
 expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({awarded:90});
 expect(await access()).toMatchObject({xp:90,lifetimeXp:90,xpToday:0,spinAvailable:false});
 expect((await pg.query('SELECT * FROM cinegeek_xp_events WHERE id=$1',[s.id])).rows).toHaveLength(1);
});
it('early ending permanently forfeits XP even if retried after the runtime',async()=>{
 const s=await focus();await ageFocus(s.id,5398);expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({status:'early',awarded:0});
 await ageFocus(s.id,7000);expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({status:'early',awarded:0});
});
it('abandon and explicit cancel cannot turn into a reward later',async()=>{
 const s=await focus();await ageFocus(s.id,6000);await call('end_cinegeek_focus',[s.id,true]);
 expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({status:'cancelled',awarded:0});
});
it('retries keep the same start time/runtime and a new session cancels the previous one',async()=>{
 const a=await focus();expect(await focus(30,98,'movie',0,0,a.id)).toEqual(a);
 const b=await focus(45,99);await ageFocus(a.id,9999);
 expect(await call('end_cinegeek_focus',[a.id,false])).toMatchObject({status:'cancelled',awarded:0});
 expect((await pg.query("SELECT id FROM cinegeek_focus_sessions WHERE user_id=$1 AND status='active'",[user])).rows).toEqual([{id:b.id}]);
});
it('same movie waits 24 hours while other movies and separate episodes remain independent',async()=>{
 const a=await focus();await ageFocus(a.id,6000);await call('end_cinegeek_focus',[a.id,false]);
 const repeated=await focus();expect(repeated.eligible).toBe(false);await ageFocus(repeated.id,6000);
 expect(await call('end_cinegeek_focus',[repeated.id,false])).toMatchObject({awarded:0});
 const other=await focus(45,99);expect(other.eligible).toBe(true);
 await pg.query("UPDATE cinegeek_focus_sessions SET ended_at=clock_timestamp()-interval '24 hours 1 second' WHERE id=$1",[a.id]);
 expect((await focus()).eligible).toBe(true);
 const ep=await focus(30,98,'tv',1,1);expect(ep.eligible).toBe(true);await ageFocus(ep.id,2000);await call('end_cinegeek_focus',[ep.id,false]);
 expect((await focus(30,98,'tv',1,1)).eligible).toBe(false);expect((await focus(30,98,'tv',1,2)).eligible).toBe(true);
});
it('unknown runtime stays timer-only and never guesses a default reward',async()=>{
 const s=await focus(null);expect(s.eligible).toBe(false);await ageFocus(s.id,10000);
 expect(await call('end_cinegeek_focus',[s.id,false])).toMatchObject({awarded:0});expect((await access()).xp).toBe(0);
});
it('runtime is service-only and another account cannot end or reuse a session',async()=>{
 await expect(call('start_cinegeek_focus',[user,randomUUID(),'movie',98,0,0,1])).rejects.toThrow('permission');
 const s=await focus(),other=randomUUID();await pg.query('INSERT INTO auth.users VALUES($1)',[other]);
 await expect(call('end_cinegeek_focus',[s.id,false],'authenticated',other)).rejects.toThrow('unavailable');
 await expect(call('start_cinegeek_focus',[other,s.id,'movie',98,0,0,1],'service_role')).rejects.toThrow('already used');
});
it('Focus awards the full runtime independently of the arcade daily cap',async()=>{
 await wallet(225);await pg.query('UPDATE cinegeek_xp SET daily_earned=225 WHERE user_id=$1',[user]);
 const s=await focus(240);await ageFocus(s.id,14401);await call('end_cinegeek_focus',[s.id,false]);
 expect(await access()).toMatchObject({xp:465,xpToday:225});
});
it('invalid runtimes roll back the attempted replacement of an active session',async()=>{
 const s=await focus();for(const bad of [0,-1,1441])await expect(focus(bad)).rejects.toThrow();
 expect((await pg.query('SELECT status FROM cinegeek_focus_sessions WHERE id=$1',[s.id])).rows[0]).toEqual({status:'active'});
});

it('the exact rollout SQL checks pass and roll all disposable fixtures back',async()=>{
 const users=await pg.query('select count(*)::int n from auth.users');
 await pg.exec(readFileSync(new URL('../docs/operations/focus-rewards-live-checks.sql',import.meta.url),'utf8'));
 expect(await pg.query('select count(*)::int n from auth.users')).toEqual(users);
});
