# Build 52 — remove recommendation Undo popup

Saving a Picked by your Geek title to Watchlist or Watched, or hiding it with Not interested, now updates the row without the Undo confirmation panel. Save failures still show an error and retain the recommendation. The existing save/dismiss persistence, replacements, filtering, ordering and other build 51 features remain unchanged.

PR #58 is merged. Source: 5db69a4a3d77c7c9010ddd8203cdf1139011b5e1. Native version 1.0 (52). Twenty-five focused recommendation and account/guest integration checks passed, as did TypeScript and the native bundle build. Signed archive and export verification passed, including Family Controls, disabled debugging and the unchanged privacy manifest. The exported JavaScript does not contain the removed confirmation panel.

The live purchase-configuration read returned salesEnabled=false. No backend deployment, website publication, spending-cap changes or App Store submission are included. Apple accepted the upload at 17:46 UTC. Processing is complete, encryption compliance is saved, and build 52 is assigned to CineGeek Owner Testing. The group shows one tester, 24 builds, and build 1.0 (52) with status Testing. The update is available in TestFlight.
