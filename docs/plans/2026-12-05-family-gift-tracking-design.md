# Family Return-Gift Tracking Design

## Goal

Track return gifts per family and provide a compact, operable Gift mode in the Pick & Drop interface.

## Design decisions

- Store gift counts on `Logistics.GiftCount`, not on individual member rows.
- Treat blank or invalid counts as zero.
- Add increments and decrements as explicit, audited admin mutations.
- Cap counts at 500.
- Count one family once for progress even when multiple gifts are given.
- Sum gift counts for actual given units.
- Derive target units from family `Members`, falling back to one per family.
- Hide travel editing and WhatsApp chat links in Gift mode.
- Retain call links and core travel controls outside Gift mode.
- Use one-spinner mutation keys so Gift One and Remove One cannot race.

## Validation

- Backend tests cover increments, decrements, caps, audits, and viewer denial.
- Browser tests cover mode switching, progress, extra gifts, removal, and hidden WhatsApp controls.

## Commits

- `e14e12a`
- `f18043c`
- `ea853d8`
- `bbbf196`
- `5a2d5e7`
