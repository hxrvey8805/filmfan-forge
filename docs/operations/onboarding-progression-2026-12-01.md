# Page 4 copy — 1 December 2026

Changed the page 4 eyebrow from “Watch, earn and collect” to “YOUR CINEMATIC PROGRESSION.” The existing mint uppercase styling is preserved. No other onboarding behavior changes.

This change is staged for the next release; TestFlight build 48 is unchanged. Its matching native overlay and `native-from-build48.patch` are in `.cinegeek-private/onboarding-progression-2026-12-01/` relative to the project root. Apply that patch to the next native workspace copied from build 48; do not overwrite the native purchase-enabled Onboarding page with the web-only source page.
