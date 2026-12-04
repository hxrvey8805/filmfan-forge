# Build 54 — library additions and moves

The Your library + picker now moves titles from conflicting shelves into the selected list. Success messages name the previous list(s). Favourites remain compatible with Watching and Watched; saved progress and movie/TV identity are preserved. Duplicate additions are blocked. The existing authenticated atomic move RPC is reused without schema or backend changes, so a failed move keeps its source.

Successful additions and moves appear first in the destination, including lists with a saved custom order. Remaining title order and compatible Favourites order are preserved. Manual My Lists and saved recommendations also add at the front. Build 53's yellow manual-refresh control and build 52's Undo-popup removal remain included.

Source: b54c5aa0befc8faf969565557db57ecf6da41520. PR #60 merged. Version 1.0 (54). The 76 focused library, database, ordering, recommendation and Smart List checks passed; TypeScript and native bundle passed. Nine live checks against disposable test-guest rows passed, covering atomic moves, retained progress, compatible Favourites, duplicate retry, rejected stale source, unchanged purchase gate and cleanup. Browser preview verified the source-list message and first position.

Signed archive/export verification passed: Family Controls present, debugging disabled, privacy manifest and native purchase gates unchanged from build 52, refresh/move/front-position code included and Undo popup absent. IPA SHA-256: f4026e29699e4542616f8dd6bc9af7583b419d8848ccdb9ade99b4f1ff2eda45.

Live salesEnabled remains false. Spending caps unchanged. No website publication or App Store submission. Build 53 remains unassigned because build 54 includes the user's additional requests. Build 54 uploaded successfully at 18:14:57 UTC and Apple processing completed. Export compliance saved. CineGeek Owner Testing now has 25 builds and one tester; version 1.0 (54) visibly shows Testing.
