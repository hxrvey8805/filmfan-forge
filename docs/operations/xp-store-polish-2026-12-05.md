# XP store preview polish — 5 December 2026

Local preview only. No deployment, native upload, App Store submission, spending-cap change or real-purchase configuration change.

## Presentation

- Match the simplified collection header, with a direct collection link.
- Replace text-only pack boxes with branded artwork using the existing CineGeek glasses, muted mint/gold colours and yellow XP buttons.
- Show the Monthly random skin offer with existing Geek artwork, its 750 XP price and confirmation flow. The artwork is decorative; no specific-skin selector is added.
- Keep pack rules and probabilities accessible in expandable details; move the XP explanation to its own disclosure.
- Keep a clear wardrobe link and remove repeated balance, tagline and rules paragraphs from the main layout.

Pack prices remain 150 XP, full-shelf replacement costs 450 XP, and random Monthly skins cost 750 XP. Annual and Free still do not receive a random-skin purchase offer. All redemption and entitlement rules are unchanged.

The isolated design preview previously rejected all pack redemptions because its fixture only implemented random skins. It now creates an openable sample pack and deducts 150 sample XP once per request. No live provider or wallet is involved.

## Verification

- 32 tests passed across `mobile-preview`, `random-skin-ui`, `pack-presentation`, `pack-decisions-ui` and `xp-redemption`.
- TypeScript application check and `git diff --check` passed.
- Browser checked at 320, 390 and 820 CSS-pixel widths. At 320 there is no horizontal overflow; both pack buttons remain aligned and 46px high.
- Sample balance: 2,000 → 1,850 after actor pack → 1,700 after director pack → 950 after confirming a random skin. The confirmed skin reveal appeared.
- Skin confirmation dismissal, pack/XP disclosures, collection navigation and wardrobe navigation verified.
- Annual layout verified without the Monthly skin offer. Existing automated coverage checks Free, Annual, insufficient XP, all skins owned, retry identity and cancellation.

Not yet checked on a physical iPhone; this remains staged for the next user-authorized TestFlight build.
