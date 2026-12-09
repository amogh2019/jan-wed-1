# Multilingual Itinerary Implementation Plan

## Implemented behavior

1. Added `Members.Language` with `en` default.
2. Added `updateLanguage` for the caller's own member row.
3. Added English/Hindi UI dictionaries.
4. Translated app-authored pages, tour copy, travel, rooms, members, and notices.
5. Added Hindi profile dropdown pending feedback.
6. Added optional `Itinerary.HindiTitle` and `Itinerary.HindiLocation`.
7. Added Hindi title/location fields to add-ceremony UI.
8. Added English fallbacks for missing Hindi itinerary values.

## Key implementation areas

- `backend/Code.gs`: `LANGUAGE_LIST`, optional columns, normalization, session projection, and add-event writes.
- `app.js`: dictionary, display helpers, profile dropdown, and viewer-facing itinerary rendering.
- `tests/backend.test.js`: language and itinerary reads/writes.
- `tests/e2e.smoke.js`: Hindi UI and pending/success behavior.
- `tests/gas-harness.js`: Hindi sheet fixtures.
- `docs/DEVELOPER_GUIDE.md`: schema and changelog.

## Verification completed

- Unknown language values normalize to English on read and are rejected on update.
- Hindi title/location fall back independently to English.
- Profile switch spinner is visible while the request is pending.
- Success toast is shown after persistence succeeds.
