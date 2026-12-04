import {readFile} from 'node:fs/promises';
const migrations = [
  '20251212124452_183e3a1b-1ce7-4ad2-8dbb-70a84d83a492',
  '20251213142548_7e9c4478-2109-4f16-87b1-4f6a23b79ec3',
  '20251220225804_a0e95db5-205f-42ba-afb7-2dd5f16412a4',
  '20251212113943_64b727ba-fc83-47eb-9a6c-12ef18c454a4',
  '20251115180934_afff8406-1d21-440e-ba6b-35c0cc4852f5',
  '20251122155759_92f1d8ce-3bf2-4992-ba51-366d73fa76f8',
  '20261013120000_companion_evidence_and_memory', '20261015153000_caption_context_revision',
  '20261015195500_companion_answer_revision', '20261106093000_quarantine_subtitle_editions',
  '20261106163000_shared_cut_revision', '20261105170000_companion_sol_budget',
  '20261113190000_companion_monthly_allowance', '20251114214139_cac7e901-0afa-4a2d-9233-df3d7be49a29',
  '20251114215942_67f42c53-f7a7-40eb-9c4c-76f082338a1b', '20251126204536_add_pack_tier',
  '20261112160000_smart_list_interpreter', '20261113200000_pro_xp_collections',
  '20261114120000_companion_spending_safeguards',
];

export async function sandboxBootstrapSql() {
  // This is a fixture schema, not a copy of any live user's data. Apply only
  // to a new empty project. The default-off policies stay off after bootstrap.
  const pieces = [];
  for (const name of migrations) {
    let sql = await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
    if (name === '20251122155759_92f1d8ce-3bf2-4992-ba51-366d73fa76f8') sql = sql.split('-- Migration 2:')[0];
    pieces.push(`-- Source: ${name}\n${sql}`);
  }
  pieces.push(await readFile(new URL('../supabase/sandbox/apple-purchases.sql', import.meta.url), 'utf8'));
  const contents = pieces.join('\n').replace(/^\s*(?:BEGIN|COMMIT);\s*$/gm, '');
  return `-- Isolated Apple Sandbox fixture only. Never execute on CineGeek live.\nBEGIN;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM auth.users)
    OR to_regclass('public.subtitle_chunks') IS NOT NULL
    OR to_regclass('public.companion_pro_entitlements') IS NOT NULL
    OR to_regclass('public.apple_sandbox_policy') IS NOT NULL THEN
    RAISE EXCEPTION 'Sandbox bootstrap requires a new empty project';
  END IF;
END $$;
${contents}
COMMIT;\n`;
}
