# Onboarding and required Focus blocking — 1 December 2026

Implemented locally; no new TestFlight upload, production deployment, purchase flag or spending-cap change. Build 46 remains the uploaded release.

## Product changes

- Step 2 retains the centred classic Geek and two labelled, non-selectable premium previews.
- Step 3 explains choosing distracting apps to block. Its demonstration remains an isolated preview: it never blocks apps or grants account XP.
- Step 4 now says “Watch. Focus. Earn.” and explains runtime-based rewards, continued blocking through breaks, and manually ending after the runtime to claim. Completed examples show a 45-minute episode earning 45 XP and a 120-minute movie earning 120 XP. Skin/pack previews and Continue remain.
- Step 5 displays the annual monthly equivalent prominently, with the full yearly charge underneath, as explicitly requested. Native StoreKit localization, purchase verification, Restore, and Continue with Free remain. If Apple supplies an annual price without a monthly equivalent, the app shows that localized annual price rather than mixing it with a USD fallback.
- Timer only and its saved-mode preference are removed. Viewing setup requires authorized, nonempty app choices before entering the room. Unsupported clients explain that the iPhone/iPad app is required.
- Both Start Focus and the lamp now require native blocking. No reward session starts after an empty/cancelled app picker or failed blocking. Blocking is checked after the server prepares the reward and again before the End claim; observed loss is latched and invalidates the session even if access returns.
- Early exits, permission loss, failed final verification, and delayed server starts after leaving cannot claim XP through this client. Intentional End freezes eligibility before releasing apps; release recovery preserves a legitimately completed result.

## Validation

The broader source run passed 89 tests and the staged native run passed 121. Two additional edge-case regressions were added; all 49 affected Focus checks then passed in both workspaces. The resulting tested selections contain 91 source tests and 123 staged native tests. TypeScript, source lint, diff whitespace checks and the native web bundle pass.

Browser visual review covered 320×568, 390×844, 440×956 and 1024×1366. Content scrolls on smaller screens, the Continue/Free controls remain reachable, and there is no horizontal overflow. See `focus-rewards-phone.jpg` and `plans-phone.jpg` in the private review folder. Actual iOS Screen Time behavior still needs a device check in a subsequent build; these tests exercise the native bridge contract with mocks.

## Release boundaries

Use the staged native workspace at `.cinegeek-private/onboarding-refinement-2026-12-01/native` relative to the project root. Its onboarding preserves the reviewed StoreKit adapter; do not replace it wholesale with the web source. Its WatchFocusPlugin.swift differs from build 46 only in three strings removing the Timer-only fallback. Native lifecycle and Family Controls entitlements, billing adapters, tier contracts, generated schema, spending caps, and the disabled production purchase flag are unchanged. The original build 46 snapshot is untouched.

No server migration or attestation protocol was added. Blocking enforcement is in the updated app; this is not proof against a modified client, direct API calls or older installed builds. Server runtime, one active session and per-title 24-hour controls remain unchanged.

The requested price hierarchy differs from Apple's subscription guidance, which says the billed total should be the most prominent price: https://developer.apple.com/app-store/subscriptions/. This local draft has not been submitted to Apple.
