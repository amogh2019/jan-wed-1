# Multilingual Itinerary — Architecture

## Current flow

```text
Profile dropdown
  -> updateLanguage
  -> Members.Language

Session
  -> language
  -> frontend UI dictionary
  -> itinerary title/location projection

Hindi mode
  -> HindiTitle/HindiLocation when present
  -> English Title/Location fallback independently
```

## Data model

- `Members.Language`: `en` or `hi`, blank defaults to `en`.
- `Itinerary.HindiTitle`: optional Hindi ceremony title.
- `Itinerary.HindiLocation`: optional Hindi location name.

## Key decisions

- UI copy uses a frontend dictionary with English fallback.
- Server-side language validation remains authoritative.
- Sheet-derived values remain English except dedicated itinerary localization columns.
- Title and location fallback are independent.
- Profile language changes show pending feedback and a success toast only after success.
