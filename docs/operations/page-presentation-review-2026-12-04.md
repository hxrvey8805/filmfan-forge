# Page presentation review — 4 December 2026

Prepared on `fix/guest-onboarding-back-2026-12-04`, after the guest onboarding back-navigation fix. Not deployed or uploaded to TestFlight.

## Changes

- Supporting copy uses a consistent 13–15px scale, with 12px labels and metadata, across onboarding, Home/library, Profile, plans, the wardrobe, arcade, Focus setup/details and reward sheets. Headings and billed prices retain their emphasis.
- Shortened list and pack copy. Kept subscription renewal terms, full annual billing, Focus conditions, reward odds, replacement costs and privacy information available and readable.
- Phone collections now use two columns for larger portraits and names; wider screens use three. The six-card limit is unchanged.
- Aligned XP-store actions and iPad plan actions. Corrected the store’s wardrobe link.
- Fixed the short-screen daily reward wheel overlapping the action and forcing horizontal overflow.
- Replaced the default light 404 page with branded CineGeek recovery UI.

## Visual checks

Used the existing isolated `mobile-preview` fixtures through the in-app browser. No live user data, purchases, AI calls or account changes were involved.

- 390 × 844: Home and library, search and results, manual and Smart List editors, Profile, Free/Pro plans, wardrobe, random-skin dialog, collection, pack reveal and decision, XP store, all five onboarding steps, Focus setup and reward details, arcade start/cast/result/daily reward, welcome, sign-in, password reset, privacy consent, account/privacy, support, privacy notice and missing-page recovery.
- 820 × 1180: Home/library, full wardrobe, subscription comparison and final onboarding pricing.
- 320 × 568: collection, onboarding pages 2 and 5, daily reward with odds collapsed/expanded. Scrollable content remains reachable; no document horizontal overflow in checked screens.
- Daily reward: dialog content width equals its client width (286px); wheel bottom is 20px above the button after the correction.
- iPad plan actions share the same bottom position. Annual total remains 32px in the comparison and 28px in onboarding; monthly equivalent is 13px.

The preview intentionally shows a design banner and web-only purchase guidance. Neither is evidence of native purchase readiness. Active iOS blocking and Apple purchase sheets were not exercised by this visual review.

## Automated validation

- 77 tests passed across onboarding-ui, guest-welcome, guest-account-conversion, pack-presentation, pack-decisions-ui, geek-wardrobe, ai-privacy-ui, focus-rewards-ui, focus-blocking-required, search-modal-viewport and storekit-ui.
- `npx tsc --noEmit -p tsconfig.app.json` passed.
- `npm run build:native` passed after final layout edits; existing bundle-size advisory remains.
- `git diff --check` passed.

## Release boundary

Real production purchases remain disabled and spending caps are unchanged. No backend or native permission configuration was changed. Build 50 remains the released TestFlight build. The back-navigation and presentation changes need the next signed build and a final phone check before submission. Actual Apple Sandbox purchase/cancel/restore verification is a separate outstanding release check.
