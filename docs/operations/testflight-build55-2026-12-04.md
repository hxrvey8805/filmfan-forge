# Build 55 — manual picks and longer Actor Connect routes

Picked by your Geek now replaces the selected All/Movies/TV batch only when its yellow refresh icon is tapped. Returning Home preserves the displayed picks and their order. Manual refresh explores other available TMDB matches even when the provider cache is unchanged, preserves hidden media, excludes saved/dismissed titles and retains existing choices on failure or when no alternatives are available. Refresh is removed from all four Your library shelves. Earlier library additions, source-list confirmation, first-position ordering and Undo-popup removal remain included.

Actor Connect accepts valid routes beyond ten connections, retaining its existing timer, cast verification and reward protections. Monthly and Annual show “Pro · unlimited games, up to 225 XP earned daily”.

Source: 18c9f29b129556f5f5ded550431992648557e9e9. PR #61 merged as d32aea7b0f1c88c6ae9b2f66a913a6a3a78602b6. Version 1.0 (55). Final client validation passed 48 checks, TypeScript and the native web bundle; earlier Actor Connect and PostgreSQL validation passed 100 checks, including longer routes, invalid bridges, late claims and idempotent rewards.

The required backend counterpart is deployed. The guarded claim-function migration changed only its path-length predicate; owner, ACL, SECURITY DEFINER and search_path remained identical. Only game-result was deployed with the updated shared verifier, and its no-token probe returned 401. The deployment receipt and rollback snapshot are recorded in pr61-actor-connect-deployment.txt and pr61-actor-connect-rollback.sql. The platform did not expose a numeric deployed function version or downloadable deployed-source hash.

Signed export verification passed: bundle identifier, Family Controls, disabled debugging, unchanged privacy manifest and native purchase gates, new rotation/Pro copy, removed old path-limit copy, retained move/front-position behaviour and absent Undo popup. IPA SHA-256: 5013a77bb0dace516f65d053b284a439f38c02ea9a4b2ce9e277c6c9dc747824.

Live salesEnabled=false was independently confirmed with the existing disposable guest. The deployment receipt confirms unchanged spending caps. No real-account data edits, AI calls, website publication or App Store submission were made.

Upload succeeded on 2026-12-04 at 18:48:04 UTC. Apple completed processing and export compliance was saved. Build 1.0 (55) was added to CineGeek Owner Testing. The group page confirms Testing, expires in 90 days, with 1 tester and 26 builds. TestFlight availability is verified; this does not submit the app for App Store review.
