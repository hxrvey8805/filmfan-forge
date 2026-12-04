# Build 53 — manual list refresh

A yellow refresh icon sits between the All/Movies/TV filter and plus icon on Home library shelves, with the same colour, icon size and aligned 44px touch targets. Picked by your Geek has the same refresh action beside its filter. The icon spins while loading, blocks repeat taps, keeps the filter/card order and preserves unsaved picks. Failed requests retain the list and allow retry. Build 52's Undo-popup removal remains included.

PR #59 is merged. Source: fdfa974b4e5fb9a86aa7d0d2e73fb40f40b789d5. Native version 1.0 (53). The existing 33 focused UI, reorder, refresh and account/guest integration checks passed; TypeScript and native bundle passed. Phone layout verified at 390px and 320px. Signed archive and export verification passed, including Family Controls, disabled debugging, unchanged privacy manifest/purchase gates and the included refresh control.

Live purchase configuration returned salesEnabled=false. Spending caps are unchanged. No backend deployment, website publication or App Store submission. Upload succeeded at 18:01 UTC. During upload the user requested add-icon library moves and source-list confirmation. Build 53 is held from group assignment while build 54 is prepared with both requested changes.
