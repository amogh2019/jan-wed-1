# Member Identity and UI Polish — Architecture

## Current flow

```text
Google credential
  -> verified token name
  -> first sign-in
  -> Members.Name set once

Admin browser
  -> member search
  -> saved-name search
  -> compact member panels
  -> existing role/group/remove controls
```

## Key decisions

- Only server-verified Google name data may initialize `Members.Name`.
- Existing or hand-edited names are never overwritten.
- Formula-like and unsafe names are sanitized or ignored.
- Member search may match partial email and saved-name text.
- The warm reading tint is decorative and click-through.
- Member identity does not change authorization or audit behavior.
