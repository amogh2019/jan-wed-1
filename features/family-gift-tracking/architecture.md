# Family Return-Gift Tracking — Architecture

## Current flow

```text
Admin browser
  -> Gift mode
  -> Gift One / Remove One
  -> incrementGiftCount / decrementGiftCount

Apps Script
  -> verify Admin
  -> validate and lock Logistics row
  -> update GiftCount (0-500)
  -> refresh Logistics
  -> AuditLog
```

## Data model

- `Logistics.GiftCount` is additive and blank/invalid values read as zero.
- Progress is calculated from family gift counts and family members.

## Key decisions

- Gift counts belong to families, not individual guests.
- Extra gifts do not add multiple gifted-family units.
- Gift One and Remove One cannot race through a shared pending key.
- Gift mode hides travel editing and WhatsApp chat links.
- Gift mutations are capped and audited.
