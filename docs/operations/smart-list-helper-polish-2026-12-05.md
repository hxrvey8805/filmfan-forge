# Smart List helper presentation — 5 December 2026

Local preview only; no deployment or TestFlight upload.

- Replaced the repeated catalogue prompt and technical text with a branded “Let Geek sort it” card, one short explanation and a yellow “Ask Geek” action.
- Retained the catalogue search as a quieter secondary action. Both buttons stay at least 44px high and stack on narrow screens.
- Put provider/data information in an expandable “About this AI helper” disclosure. The existing explicit privacy consent flow remains unchanged.
- Recognised rules show a compact “Ready to sort” state. AI suggestions retain explicit “Use this rule” confirmation before saving; clarify, edit and failure paths remain available.
- No changes to matching logic, requests, providers, quotas, spending caps or real purchase configuration. No live AI call was made for this visual task.

Validation: 34 existing tests passed across Smart List editor, AI privacy, Pro access UI and AI client coverage; application TypeScript and diff checks passed. Browser verified initial unresolved description, recognised Horror rule, expandable provider details and cancelling the consent screen. Checked 320px and 390px phone widths with no page/button overflow and 44px action targets. The new-list draft is left open in the local preview without saving a list.

## Consent copy follow-up

The Smart List consent screen now shows: “Geek uses AI to suggest a Smart List rule. Only your description is sent to OpenRouter and Baidu (ERNIE).” The remembered-choice/settings explanation moved inside the initially collapsed Privacy details, alongside the existing data, purpose, provider-retention information and privacy notice link. Allow and continue and Not now stay visible. No consent persistence, version or permission checks changed.

Verified the collapsed and expanded screens in the browser. All 22 focused privacy, Smart List editor and AI client tests passed; TypeScript and diff checks passed. No AI request was sent, and no TestFlight upload or deployment occurred.
