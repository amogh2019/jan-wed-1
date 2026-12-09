# Google Form Guest Onboarding — Architecture

## Current flow

```text
Admin browser
  -> listFormResponses
  -> read-only Form Responses 1 sheet
  -> choose groups and submit onboardFormResponse

Apps Script
  -> authenticate Google ID token
  -> verify Admin role
  -> parse family members/travel fields
  -> write Members and Logistics safely
  -> audit onboarding writes

Atithi browser
  -> session
  -> only primary/family emails see matching My Travel rows
```

## Data model

- `Form Responses 1` is read-only and never renamed or rewritten.
- `Members.Groups` receives selected active labels for newly onboarded members.
- `Logistics.FormResponse` identifies repeat submissions.
- `Logistics.FamilyEmails` grants matching family emails access to My Travel.

## Key decisions

- The form sheet is never treated as writable.
- Repeat submissions use an idempotency key before creating travel.
- Legacy rows match through normalized email/name/date fields.
- Unknown or archived groups cannot be assigned.
- Duplicate, moved, or mismatching form rows are treated safely and reported.
- Formula-like names and unusable travel values are neutralized or blanked.
