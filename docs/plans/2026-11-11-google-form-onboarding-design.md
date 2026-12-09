# Google Form Onboarding Design

## Goal

Let admins turn Google Form sign-ups into member and travel records in one action, including repeat submissions and family email access.

## Design decisions

- Treat `Form Responses 1` as read-only. No response-tab rename or reshaping.
- Discover source columns by header text and preserve unrelated form columns.
- Split family emails, normalize them, and ignore invalid entries.
- Store `Logistics.FormResponse` only as an idempotency key.
- For repeat submissions, create one travel plan per response key rather than merging with the original family record.
- Match legacy travel rows by normalized email + family name + arrival/departure when no response key exists.
- Add active group labels to newly onboarded members by default, while archived or unknown labels are not assigned.
- Keep group assignment optional and validate it server-side.
- Preserve family members' existing group assignments during onboarding.
- Return family travel rows and a family contact only to authenticated family emails.

## Validation

- Unit coverage in `tests/form-onboarding.test.js`.
- Browser coverage in `tests/e2e.smoke.js`.
- Verify formula-like names and unusable dates are neutralized or blanked.
- Verify repeat and legacy matching remain idempotent.

## Commits

- `bfdf4cc`
- `34dd500`
- `c28ef51`
- `d297f0a`
