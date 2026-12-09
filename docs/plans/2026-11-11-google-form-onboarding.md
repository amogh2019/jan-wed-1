# Google Form Onboarding Implementation Plan

## Implemented behavior

1. Added read-only form-response discovery and parsing.
2. Added `listFormResponses` for admins.
3. Added `onboardFormResponse` under the script lock.
4. Added member and travel writes with formula-injection protection.
5. Added optional `Logistics.FormResponse` and `Logistics.FamilyEmails` columns.
6. Added repeat-submission and legacy-row matching.
7. Added per-response group selection in the admin UI.
8. Added My Travel visibility for the primary and family emails.

## Key implementation areas

- `backend/Code.gs`: form sheet discovery, parsing, onboarding lock, and travel matching.
- `app.js`: sign-up card, warnings, group picker, onboarding action, and My Travel rendering.
- `tests/form-onboarding.test.js`: backend parsing and idempotency.
- `tests/e2e.smoke.js`: admin UI and guest travel coverage.
- `docs/DEVELOPER_GUIDE.md`: API, schema, changelog, and security notes.

## Verification completed

- Unit tests cover missing/overridden form sheets, date handling, formulas, family emails, repeat sign-ups, legacy matches, and groups.
- Browser tests cover loading, selecting groups, onboarding, preserving drafts, and guest family travel.
- Sheet changes remain additive and setup stays idempotent.
