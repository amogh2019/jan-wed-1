# Member Identity and UI Polish — Test Specification

## Backend

- First sign-in saves the verified Google name.
- Existing names are not overwritten.
- A token without a name does not block sign-in.
- Lock contention retries capture on a later sign-in.
- Formula-like names are neutralized.
- Removing and re-adding a member allows name capture again.
- Guests never receive the member list.

## Browser

- Admin member cards show the saved name before Added by.
- Search matches partial emails and saved names.
- The invite card and member panels remain visually distinct.
- Warm tint remains click-through.
- 44px+ touch targets and reduced-motion behavior remain intact.

Relevant commits: `b93cc99`, `526f256`, `90c44f0`.
