import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {readProAccess,canWear} from '../src/lib/pro-access';
const pg=new PGlite();
const owner='00000000-0000-0000-0000-000000000001';
const other='00000000-0000-0000-0000-000000000002';
const sql=readFileSync(new URL('../docs/operations/private-monthly-beta.sql',import.meta.url),'utf8');
beforeAll(async()=>{
 await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA auth TO authenticated;
 CREATE TABLE public.user_stats(user_id uuid PRIMARY KEY,coins integer);
 CREATE TABLE public.companion_sol_budget(limit_micro_usd bigint,committed_micro_usd bigint);
 INSERT INTO companion_sol_budget VALUES(5000000,1234567);
 INSERT INTO auth.users VALUES('${owner}'),('${other}');
 INSERT INTO user_stats VALUES('${owner}',125),('${other}',500);`);
 await pg.exec(sql);
 await pg.query(`INSERT INTO cinegeek_private_monthly_grants VALUES($1,now()-interval '1 minute',now()+interval '1 month',false,'Requested owner test access; no purchase')`,[owner]);
});
afterAll(()=>pg.close());
async function call(name:string,user=owner,role='authenticated'){
 return pg.transaction(async tx=>{
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[user]);
  await tx.exec(`SET LOCAL ROLE ${role}`);
  return (await tx.query<{result:unknown}>(`SELECT public.${name}() result`)).rows[0].result;
 });
}
it('returns a validated Monthly plan without a purchase, free skins or new question quota',async()=>{
 const result=readProAccess(await call('get_cinegeek_access'));
 expect(result).toMatchObject({userId:owner,plan:'monthly',purchasesEnabled:false,smartLists:true,allSkins:false,xp:125,unlockedSkins:[]});
 expect(canWear(result,'jedi')).toBe(false);
 expect(await call('get_companion_allowance')).toEqual({mode:'beta'});
 expect((await pg.query('SELECT * FROM companion_sol_budget')).rows).toEqual([{limit_micro_usd:5000000,committed_micro_usd:1234567}]);
 expect((await pg.query('SELECT * FROM user_stats ORDER BY user_id')).rows).toEqual([{user_id:owner,coins:125},{user_id:other,coins:500}]);
});
it('does not grant other accounts or anonymous callers access',async()=>{
 expect(await call('get_cinegeek_access',other)).toBeNull();
 expect(await call('get_companion_allowance',other)).toEqual({mode:'unavailable'});
 await expect(call('get_cinegeek_access','','anon')).rejects.toThrow('permission');
 await expect(call('get_cinegeek_access','')).rejects.toThrow('Sign in required');
});
it('cannot be self-granted, read or extended by application roles',async()=>{
 for(const role of ['anon','authenticated','service_role']){
  await expect(pg.transaction(async tx=>{await tx.exec(`SET LOCAL ROLE ${role}`);await tx.query('SELECT * FROM cinegeek_private_monthly_grants');})).rejects.toThrow('permission');
  await expect(pg.transaction(async tx=>{await tx.exec(`SET LOCAL ROLE ${role}`);await tx.query("UPDATE cinegeek_private_monthly_grants SET expires_at=now()+interval '10 years'");})).rejects.toThrow('permission');
 }
});
it('expires and revokes without altering the saved wallet or AI budget',async()=>{
 await pg.query('UPDATE cinegeek_private_monthly_grants SET revoked=true');
 expect(await call('get_cinegeek_access')).toBeNull();
 expect(await call('get_companion_allowance')).toEqual({mode:'unavailable'});
 await pg.query("UPDATE cinegeek_private_monthly_grants SET revoked=false,starts_at=now()-interval '2 days',expires_at=now()-interval '1 day'");
 expect(await call('get_cinegeek_access')).toBeNull();
});
