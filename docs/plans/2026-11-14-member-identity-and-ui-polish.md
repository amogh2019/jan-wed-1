# Member Identity and UI Polish Implementation Plan

## Implemented behavior

1. Added optional `Members.Name`.
2. Captured the verified Google name on first sign-in.
3. Preserved existing and hand-edited names.
4. Added the warm reading-mode tint.
5. Refined member search and invite panel presentation.
6. Reduced the invite-card and Announce control density.
7. Added browser and unit coverage for names and UI.

## Key implementation areas

- `backend/Code.gs`: token picture/name parsing, set-once name write, and admin-only member projection.
- `app.js`: name fallback/search rendering and panel presentation.
- `index.html`: warm-tint overlay.
- `tests/member-name.test.js`: set-once and formula-safety behavior.
- `tests/e2e.smoke.js`: UI and admin-only coverage.

## Verification completed

- Missing token names still allow sign-in.
- A lock conflict leaves the name for retry on the next sign-in.
- Removed and re-added members can capture a name again.
- Guests never receive the admin member list.
