# Rooms and My Room — Architecture

## Current flow

```text
Admin browser
  -> Stays manager
  -> add/archive stay
  -> assign/clear rooms

Apps Script
  -> authenticate and verify Admin
  -> validate stay/member/room
  -> update Members.Stay/Room
  -> write AuditLog
  -> refresh stay catalog and member data

Atithi browser
  -> session.myRoom
  -> own place of stay and room only
```

## Data model

- `Stays`: `Label`, `Status`.
- `Members.Stay`: one place-of-stay label.
- `Members.Room`: room name, maximum 20 characters.
- `session.myRoom`: caller-only projected assignment.
- `session.stayCatalog`: admin-only catalog.

## Key decisions

- Existing assignments remain valid for archived stays.
- Archived stays cannot receive new assignments.
- Batch assignment updates several member rows in one operation.
- Guests receive no occupancy or member-list data.
- Admin and Atithi views use role-specific labels and help copy.
