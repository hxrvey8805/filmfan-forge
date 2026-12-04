# TestFlight build 47 — 1 December 2026

Version 1.0 (47) is uploaded, processed and assigned to CineGeek Owner Testing (Internal, one tester). Export compliance and What to Test are saved. Apple build ID: 3691fbbf-ab62-4b48-a090-f8fb42d497e6. No App Store resubmission was performed.

Includes the centred Geek onboarding, Pulp Geek replacing the Jedi premium preview, completed Focus reward examples and explanation, annual monthly equivalent presentation, Continue with Free, and required app blocking for Focus. Existing wardrobe skins remain available; only the onboarding preview changed.

123 release tests, TypeScript and native web synchronization passed. Xcode archive and export passed. Signed IPA verification confirms the app and provisioning profile contain Family Controls, production purchases are disabled, and get-task-allow is false. The Pulp preview was visually checked at 390×844. This does not claim a real-device Focus reward test; the user will try this build on their phone.

Native workspace and private receipts: `.cinegeek-private/focus-onboarding-build47-2026-12-01/` relative to the project root. Use its native workspace as the next release baseline; preserve its StoreKit overlay. Source implementation commit: cb160de (includes 4ee4e85 and 792f5ed).

No server deployment, database changes, AI calls or spending-cap changes. Real purchases remain disabled.
