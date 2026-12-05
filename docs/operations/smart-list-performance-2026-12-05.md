# Smart List loading and recovery — 5 December 2026

Implemented locally on top of the collection-page cleanup. No website/backend deployment, TestFlight upload or App Store submission. Purchase settings, AI models and spending caps are unchanged; no paid AI calls were used.

## Problems addressed

- Catalogue facts previously lived only in memory, expired after one hour and were keyed by the exact combination of requested fields. Restarting the app lost them, and differently shaped rules repeated the same title/field lookups.
- Closed folders warmed only newly added titles. Initial scans, interrupted remaining batches and failed background checks could stay unfinished until the folder was opened again.
- The library database read had no pagination, so libraries beyond the API response limit could be silently truncated.

## Resulting behaviour

- Public catalogue facts persist in IndexedDB and are reused per movie/TV ID and field. Ordinary verified facts stay fresh for 24 hours, release dates for one hour and empty/unknown results for five minutes. Expired storage is pruned on writes. Storage errors fall back to online checks without blocking list access indefinitely.
- Saved Pro Smart Lists start preparing on Home while their folders are closed. Source changes resume all remaining work. Added titles get priority; removals affect membership immediately.
- Foreground and background readers share pending work. At most two catalogue requests run together, and opening a folder promotes its queued jobs. Failed reads retain successful batches and get the existing bounded automatic retry; online, focus and visibility recovery also work for closed folders.
- Client timeouts and HTTP 504 on a large batch trigger one pass in smaller batches of five. Retry-After is respected across all lists. Unknown catalogue data remains unknown and cannot become a false positive for a negated rule.
- The authenticated library read uses ordered ID cursor pages of 500 and an initial exact count, with cancellation of superseded reads. It serves both signed-in and anonymous guest identities through the existing authenticated client. No schema/RPC changes.

## Verification

148 checks passed across 15 test files: Smart List interpretation, franchise and release matching, persistent/shared metadata, backoff, closed-folder recovery, source changes during scans, large-library pagination and Home/recommendation integration. TypeScript and the native web bundle passed. Existing Browserslist/bundle-size warnings remain unrelated.

Real browser storage check on this Mac: 2,000 synthetic title records restored after a full page reload in 98 ms, with zero catalogue fetches. Adding one more title made one request. The initial synthetic-data storage run took 238 ms and 100 batches; that is not an online catalogue latency measurement. The fixture is retained privately in `.cinegeek-private/smart-list-performance-2026-12-05/browser-check.html` outside the app repository and used the separate localhost origin.

Public Wikidata checks confirmed Home Alone as Christmas and Casino Royale (TMDB 36557) / Skyfall as James Bond. The final three-title lookup took 1.292 seconds with two records already cached. In the actual sample app preview, creating Action produced four verified matches, and all four were ready after a full reload and reopening the folder.

## Limits

An uncached library still needs network requests proportional to the distinct titles/fields it needs, and external catalogue omissions/outages cannot be made instantaneous or perfectly complete. No title-name guessing or relaxed matching was introduced. Persistent storage can be cleared by the operating system or browser. This is desktop browser verification, not a phone/TestFlight performance measurement.
