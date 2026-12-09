# Family Gift Tracking — Test Specification

## Backend

- Increment requires Admin and adds one unit.
- Decrement requires Admin and never drops below zero.
- Counts are capped at 500.
- Blank/invalid counts read as zero.
- Audit entries record mutations.
- Viewer calls are refused.

## Browser

- Gift mode hides Add Travel and travel editing.
- Gift One increments and switches to Gift one more.
- Remove One decrements and disappears at zero.
- Progress uses one unit per gifted family.
- Extra gifts increase gift units but not gifted-family count.
- WhatsApp chat links are hidden in Gift mode.

Relevant commits: `e14e12a`, `f18043c`, `ea853d8`, `bbbf196`, `5a2d5e7`.
