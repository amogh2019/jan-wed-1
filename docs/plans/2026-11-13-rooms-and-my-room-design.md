# Rooms and My Room Design

## Goal

Give admins a room-assignment workflow and guests a privacy-safe view of only their own place of stay.

## Design decisions

- Add a dedicated `Stays` registry; no room names are invented or inferred.
- Store one `Stay` and `Room` pair on each `Members` row.
- Keep assignments as plain text and limit room names to 20 characters.
- Allow archived stays to remain on existing assignments but exclude them from new choices.
- Assign several members to one room in one atomic action.
- Keep guest data projection limited to `session.myRoom`.
- Remove the global Assign Room button so assignment origin is explicit.
- Use role-specific labels:
  - Atithi: **My Room** / **Place of Stay**
  - Admin: **Rooms** / **My Place of Stay**
- Keep the Places of Stay and unassigned-member areas visible and accessible.

## Validation

- Backend tests cover authorization, stay/room validation, moves, clears, and batch assignment.
- Browser tests cover role labels, own-room visibility, room search, collapsed UI, and privacy boundaries.

## Commits

- `8e2c5e7`
- `958e89d`
- `0be5332`
- `862f9be`
- `672a0c7`
- `0c86f55`
