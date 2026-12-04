# TestFlight 1.0 (48) — 1 December 2026

Released the cinematic onboarding refinements from source commit `902f0cc` to the existing CineGeek Owner Testing internal group. Apple confirmed Group (1), CineGeek Owner Testing, Internal, 1 tester. Export compliance was saved and What to Test showed Saved. Apple build ID: `dfcc47c5-2ce9-4e06-80ef-d361961ce8a6`.

The five-step onboarding includes persistent Classic, Pulp and Spider-Geek previews, clearer Focus and fixed-runtime XP guidance, cinematic-companion wording, and the full annual charge above its monthly equivalent. Continue with Free remains available. The existing native StoreKit overlay preserves localized prices and Restore. Timer-only mode remains removed; real Focus requires Screen Time permission and selected apps to block.

The isolated native release is stored at `.cinegeek-private/onboarding-build48-2026-12-01/` relative to the project root. It was copied from the reviewed onboarding-feedback native workspace, preserving the purchase overlay and protected native Focus files. The previous build 47 archive remains unchanged.

Validation: 131 tests across 13 release test files passed, along with TypeScript, the native web build, Capacitor sync, the signed archive and App Store export. The exported app is version 1.0, build 48, bundle `app.cinegeek.mobile`; its signature and provisioning profile both contain Family Controls. Production purchases are disabled and the profile is for App Store distribution. Upload succeeded; Apple processing and export compliance are complete.

IPA SHA-256: `32ed66c96a4a7cbadcb127c63e82eddb2cebe2d1cc8785c23eb65052bf797838`.

Onboarding appears after a new signup. Updating an existing account keeps its Home and saved library; there is no onboarding replay control. Phone installation and the user's visual check remain for the tester.

No server deployment, database changes, AI calls, spending-cap changes, real-purchase activation or App Store submission were performed.
