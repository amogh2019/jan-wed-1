# Rooms and My Room — Test Specification

## Backend

- Add/archive stay actions require Admin.
- Duplicate active stays are rejected.
- Member, room, and stay validation is enforced.
- Batch assignment updates several members.
- Moves and clears are audited once.
- Archived stays preserve existing assignments.
- Guest sessions expose only `myRoom`.

## Browser

- No global Assign Room control exists.
- Admin own-room card uses My Place of Stay.
- Atithis see My Room, Place of Stay, and the help line.
- Guests cannot see other occupants.
- Places of Stay and unassigned member areas remain accessible.
- Assignment controls show pending feedback.

Relevant commits: `8e2c5e7`, `958e89d`, `0be5332`, `862f9be`, `672a0c7`, `0c86f55`.
