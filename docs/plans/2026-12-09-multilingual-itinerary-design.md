# Multilingual Itinerary Design

## Goal

Let a member choose English or Hindi and replace supported itinerary fields with Hindi sheet values when available.

## Design decisions

- Store language preference on the member row.
- Keep UI translations in a frontend dictionary with English fallback.
- Use server normalization to reject invalid language values.
- Keep Sheet-derived data English unless a dedicated Hindi column exists.
- Add optional `HindiTitle` and `HindiLocation` itinerary fields.
- Fall back independently for title and location when the Hindi value is blank.
- Add Hindi fields to the add-ceremony form but keep English title/location as the primary sheet values.
- Show mutation feedback beside the profile dropdown while `updateLanguage` is pending.
- Keep the success toast after backend success only.

## Validation

- Backend tests cover language persistence and Hindi itinerary reads/writes.
- Browser tests cover dropdown loading, success toast, Hindi rendering, and English fallback.
- Setup tests verify additive non-destructive sheet migrations.

## Commits

- `80b0344`
- `95f654b`
- `9ecfd5e`
