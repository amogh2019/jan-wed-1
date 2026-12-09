# Google Form Onboarding — Test Specification

## Backend

- Missing and overridden response sheets are reported.
- Primary and family emails are normalized and deduplicated.
- Invalid travel values are blanked with warnings.
- Repeat responses create one travel plan per response key.
- Identical submissions do not create duplicate plans.
- Legacy rows match by email, name, and dates.
- Active selected groups are stored on new members.
- Existing member groups and archived groups remain untouched.
- Unknown, duplicate, and excessive groups are rejected or bounded.
- Viewer calls are refused and admin writes are audited.

## Browser

- Admin sees a load button and sign-up warnings.
- Already-onboarded sign-ups are summarized.
- Each sign-up starts with active groups selected.
- Onboarding sends the response row, primary email, and chosen groups.
- Failed requests preserve the draft and restore the control.
- Successful requests update member/travel state.

Relevant commits: `bfdf4cc`, `34dd500`, `c28ef51`, `d297f0a`.
