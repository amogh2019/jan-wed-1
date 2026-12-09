# Multilingual Itinerary — Test Specification

## Backend

- Unknown and blank member languages read as English.
- Unknown update values are rejected.
- Language update changes only the caller's row.
- Hindi title/location write and read preserve sheet values.
- English fallbacks remain available for blank Hindi values.
- Sheet setup appends missing columns without altering existing data.

## Browser

- Profile dropdown disables with a spinner while pending.
- Success toast appears after persistence succeeds.
- Hindi navigation and page copy translate.
- Hindi itinerary cards use Hindi title/location.
- Blank Hindi values fall back to English.
- Switching back to English restores English itinerary text.

Relevant commits: `80b0344`, `95f654b`, `9ecfd5e`.
