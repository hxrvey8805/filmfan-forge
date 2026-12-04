-- Read-only. No user content, identifiers, tokens or secrets in the results.
BEGIN READ ONLY;
SELECT jsonb_build_object(
 'production_verification',(SELECT enabled FROM apple_production_policy WHERE id),
 'production_sales',(SELECT sales_enabled FROM apple_production_policy WHERE id),
 'sandbox_verification',(SELECT enabled FROM apple_review_policy WHERE id),
 'sandbox_sales',(SELECT sales_enabled FROM apple_review_policy WHERE id),
 'global_cap',(SELECT limit_micro_usd FROM companion_sol_budget WHERE id='sol-beta'),
 'user_cap',(SELECT user_month_limit_micro_usd FROM companion_usage_policy WHERE id),
 'question_cap',(SELECT question_limit_micro_usd FROM companion_usage_policy WHERE id),
 'guest_restore_installed',to_regprocedure('public.apple_production_restore_guest(uuid,jsonb)') IS NOT NULL
) AS controls;
SELECT c.relname AS table_name,c.relrowsecurity AS rls,
 has_table_privilege('authenticated',c.oid,'SELECT') AS client_read,
 has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE') AS client_write,
 (SELECT jsonb_agg(jsonb_build_object('cmd',p.cmd,'roles',p.roles,'using',p.qual,'check',p.with_check))
  FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN
 ('user_titles','user_stats','user_ai_usage','cinegeek_games','cinegeek_ai_permissions','smart_list_interpretations','user_collection','user_packs','cinegeek_xp','cinegeek_xp_events','cinegeek_unlocks',
  'cinegeek_focus_sessions','cinegeek_private_test_grants','cinegeek_private_monthly_grants',
  'companion_pro_entitlements','apple_review_entitlements','apple_production_owners','apple_review_owners',
  'subtitle_chunks','season_summaries','ai_conversations') ORDER BY c.relname;
SELECT p.oid::regprocedure::text AS function_name,md5(pg_get_functiondef(p.oid)) AS definition_md5,
 p.prosecdef AS security_definer,p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN
 ('apple_production_deliver','apple_review_deliver','apple_review_can_deliver','active_companion_entitlement',
 'get_apple_purchase_configuration','get_apple_review_configuration','apple_production_owner',
 'apple_review_owner','apple_production_restore_guest','apple_review_restore_guest') ORDER BY p.proname;
SELECT t.tgname AS trigger_name,pg_get_triggerdef(t.oid) AS definition,p.proname AS function_name,pg_get_functiondef(p.oid) AS function_definition
FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
WHERE t.tgrelid='auth.users'::regclass AND NOT t.tgisinternal;
ROLLBACK;
