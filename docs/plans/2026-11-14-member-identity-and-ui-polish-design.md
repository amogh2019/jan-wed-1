# Member Identity and UI Polish Design

## Goal

Improve admin member identification and refine the visual density of member and announcement areas without changing authorization or sheet ownership rules.

## Design decisions

- Capture only a verified Google display name, never a client-supplied name.
- Save `Members.Name` once and never overwrite existing names.
- Respect hand-edited sheet names.
- Sanitize names and neutralize formula-like values.
- Show names before "Added by" on admin member cards.
- Add a warm, click-through reading tint rather than changing content layout.
- Keep member search in one dedicated card with live result count and Clear action.
- Preserve 44px+ controls and reduced-motion behavior.

## Validation

- Backend tests verify set-once behavior, formula safety, token-name absence, lock races, removal/re-addition, and admin-only member data.
- Browser tests verify name display/search and UI presentation.

## Commits

- `b93cc99`
- `526f256`
- `90c44f0`
