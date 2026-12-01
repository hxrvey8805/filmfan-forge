# Onboarding visual refinement — 1 December 2026

Ready locally; no new TestFlight upload, deployment, purchase flag or spending cap change.

- Step 2: centred classic Geek with heading and caption underneath; two premium previews remain labelled and non-selectable.
- Step 4: completed +90 XP example shown immediately; removed play/replay interaction. Demonstration still never grants account XP.
- Step 5: mascot and Pro label occupy separate rows, compact plan cards and readable supporting copy. Continue with Free remains available. Native Free and Restore actions share a row.
- Annual charge remains more prominent than its monthly equivalent per https://developer.apple.com/app-store/subscriptions/. The annual total is now 22px instead of 29px; equivalent is 14px instead of 11px.

Validation: 30 source tests; 48 staged native tests, including localized Apple pricing, verified purchase/restore, Free completion and disabled production purchases. TypeScript, source ESLint and native web bundle pass. Browser layout inspected at 320×568, 390×844, 440×956 and 1024×1366. Smaller screens scroll content while keeping actions reachable.

For the next native release, use the reviewed overlay in `.cinegeek-private/onboarding-refinement-2026-12-01/native` (relative to project root). Its Onboarding.tsx preserves the existing StoreKit adapter; do not replace it wholesale with the web-only source. The original build 46 snapshot is unchanged. See sibling review.json for protected-file hashes and plans-phone.jpg for the final screen preview.
