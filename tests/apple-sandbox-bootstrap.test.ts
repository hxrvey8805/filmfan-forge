import {it, expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
import {sandboxBootstrapSql} from '../tools/apple-sandbox-schema.mjs';

async function emptyDatabase() {
  const pg = new PGlite({extensions: {vector}});
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;`);
  return pg;
}
it('bootstraps the actual isolated fixture atomically with all access and AI switches off', async () => {
  const pg = await emptyDatabase();
  try {
    await pg.exec(await sandboxBootstrapSql());
    expect((await pg.query('SELECT enabled FROM apple_sandbox_policy')).rows).toEqual([{enabled: false}]);
    expect((await pg.query('SELECT enabled FROM companion_usage_policy')).rows).toEqual([{enabled: false}]);
    expect((await pg.query('SELECT * FROM apple_sandbox_testers')).rows).toHaveLength(0);
    await expect(pg.exec(await sandboxBootstrapSql())).rejects.toThrow('new empty project');
  } finally {await pg.close();}
});
it('refuses a project with existing users before creating the test tables', async () => {
  const pg = await emptyDatabase();
  try {
    await pg.exec("INSERT INTO auth.users VALUES('00000000-0000-4000-8000-000000000001')");
    await expect(pg.exec(await sandboxBootstrapSql())).rejects.toThrow('new empty project');
    await pg.exec('ROLLBACK');
    expect((await pg.query("SELECT to_regclass('public.apple_sandbox_policy') AS found")).rows).toEqual([{found: null}]);
  } finally {await pg.close();}
});
