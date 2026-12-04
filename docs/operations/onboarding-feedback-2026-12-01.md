# Onboarding feedback — 1 December 2026

Released to CineGeek Owner Testing as TestFlight 1.0 (48) on 1 December 2026. See `testflight-build48-2026-12-01.md` for release validation. Real purchases remain disabled.

The five-step tour now uses cinematic-companion wording throughout. Classic, Pulp and Spider-Geek are selectable, labelled previews. The selected preview persists in the account-scoped onboarding draft and appears in the Focus demo and paywall. Completing onboarding still saves only title picks and completion metadata: preview selection never equips or grants a premium skin.

Focus copy explicitly describes app blocking. The reward screen explains official-runtime XP, continued blocking during breaks and claiming a fixed reward; it includes completed examples, a brief Arcade introduction and compact skin/pack previews. The paywall distinguishes Pro benefits from Free tracking, Focus XP and one daily Arcade game. Annual remains the default for new drafts; a saved Monthly choice is preserved. Continue with Free and the native Restore control remain visible.

The user explicitly chose the full annual charge as the prominent price, with the monthly equivalent underneath. The native StoreKit overlay retains localized prices and adds an annual saving percentage calculated from the same currency and product batch. Missing or invalid saving metadata suppresses the percentage. The USD design preview derives its 30% saving from the configured $5.99/month and $49.99/year prices.

Validation: 20 source onboarding tests and 57 native onboarding/purchase tests pass; TypeScript and changed-file ESLint pass in both workspaces. Source and native web builds pass. Swift plugin syntax and the extracted StoreKit product mapping type-check against the iOS Simulator SDK. Responsive browser review covers 320×568, 390×844, 440×956 and 768×1024. The selected Geek persists after reload, the smallest layout scrolls without horizontal overflow, and Free/Restore stay accessible. These are local checks, not an uploaded-build or live purchase test.

Next native baseline: `.cinegeek-private/onboarding-feedback-2026-12-01/native/` relative to the project root, copied from immutable build 47. Its sibling `native-from-build47.patch` and `changed-files.json` preserve the eight changed native files, including the StoreKit overlay. Do not replace its Onboarding page with the web-only source page. Screenshots and test logs are alongside the native workspace.

No database changes, AI calls, spending-cap changes, live purchase activation or App Store submission.
