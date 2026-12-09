# Developer Guide

Everything needed to keep building this app. Read this before changing code.

## 1. What the app is

An **invite-only, festive PWA** for a 3-day event, hosted for free on GitHub Pages.

- **Frontend:** static HTML/JS + Tailwind, installable ("Add to Home Screen"), works offline from cache. Offline schedule data contains everyone-events as of the last sync and expires after 15 minutes. Audience changes made while a device is offline cannot be known until it reconnects.
- **Backend:** one Google Sheet + Google Apps Script web app (`backend/Code.gs`).
- **Login:** Google sign-in is **mandatory**. Only emails in the `Members` tab get in.
- **Roles:** `Admin` (can change things) and `Atithi` (read-only guest; called `Viewer` before v1.4 — legacy `Viewer` cells and requests are still accepted as Atithi).
- **Push:** OneSignal Web Push; sent server-side for Live events and standalone Admin broadcasts.
- **WhatsApp:** "Set Live & Broadcast" opens `https://api.whatsapp.com/send?text=…` with an editable, pre-formatted message.

## 2. File map

| File | Purpose |
|---|---|
| `index.html` | App shell: header, nav, view containers, fonts, CSP. |
| `app.js` | All frontend logic (modules listed in section 5). |
| `config.js` | **Public** settings: event name/dates/blessing/hosts, Apps Script URL, Google Client ID, OneSignal App ID. |
| `src/styles.css` → `styles.css` | Tailwind source → built CSS (`npm run build:css`). Commit both. |
| `tailwind.config.js` | Festive palette (marigold, maroon/sindoor, haldi), fonts. |
| `fonts/` | Self-hosted Poppins + Yatra One (incl. Devanagari). |
| `icons/` | PWA icons, `icon-80.png` (header logo, 2x), `mandala.svg` decoration. |
| `manifest.json` | PWA install metadata. `name`/`short_name` are copied from `config.js` by `npm run sync:config`. |
| `scripts/sync-config.js` | Copies the app name from `config.js` into `manifest.json` and `index.html`. |
| `service-worker.js` | Shell cache (`CACHE_VERSION`), network-first for API. |
| `backend/Code.gs` | Entire backend. Paste into the Sheet's Apps Script editor. |
| `types/globals.d.ts` | Editor-only type hints (GSI `google`, `Guest` rows, form fields) for IDE inspections. Not loaded by the browser. |
| `tests/` | `gas-harness.js` (runs Code.gs in Node with fake sheets), `backend.test.js`, `rooms.test.js` (places of stay & room assignment), `config-sync.test.js` (app name in sync), `e2e.smoke.js` (Playwright). |
| `features/` | Root-level feature architecture, phases, API/data/test specifications. |
| `docs/plans/` | Design and implementation records for feature work. |

## 3. Google Sheet data model

Tab names and required columns (exact header text; case/space differences are tolerated on read):

| Tab | Required columns | Optional (added later) |
|---|---|---|
| `Itinerary` | EventID, Day, Time, Title, Location, Status (`Upcoming`/`Live`/`Completed`) | MapLink (Google Maps link), Group (comma-separated audience labels; blank means everyone), HindiTitle, HindiLocation (Hindi view fallbacks to English Title/Location when blank) |
| `Logistics` | ID, Name, Members, Contact, ArrivalDateTime, DepartureDateTime, Mode, PickupStatus (`Pending`/`Picked Up`) | Email (guest's Google email → their "My Travel" tab), DropStatus (`Pending`/`Dropped Off`, backfilled `Pending`), FormResponse (Timestamp of the Google Form response the row was created from), FamilyEmails (comma-separated extra emails that also see the row on "My Travel"; filled from the form's family emails, editable by hand in the Sheet), GiftCount (number of return gifts given to this family, blank/invalid reads as `0`) |
| `Members` | Email, Role (`Admin`/`Atithi`; legacy `Viewer` = Atithi), AddedBy, AddedDate | TourStatus (`Pending`/`Completed`/`Skipped`), TourCompletedAt, Groups (comma-separated labels), NotificationsClearedAt, Name (Google display name, saved once at first sign-in), Stay (place-of-stay label), Room (room number/name, ≤20 chars), Language (`en`/`hi`, blank defaults to `en`) |
| `AuditLog` | Timestamp, UserEmail, ActionCategory, Details | |
| `Notifications` | Timestamp, Title, Message, EventID, Groups, SentBy, PushStatus (created by `setup()`; one row per app announcement) | |
| `Groups` | Label, Status (`Active`/`Archived`; created by `setup()`) | |
| `Stays` | Label, Status (`Active`/`Archived`; "Place of Stay" registry — hotels/homes; created by `setup()` or on the first `addStay`) | |
| `Form Responses 1` | Google Form's own response tab (**read-only**; never written or reshaped by the app). Columns matched by header text: `Email address`, `Name of the Family / Person`, `Number of Members`, `Contact Number`, `Date Time of Arrival`, `Date Time of Departure`, `Mode of Transport`, `Family Member's Email Addresses`. Tab name overridable with Script Property `FORM_RESPONSES_SHEET`. | |

- Required columns: defined in `HEADERS` in Code.gs. Optional: `OPTIONAL_HEADERS`. Defaults for blanks: `BACKFILL`.
- The legacy `Admins` tab (from v1) is migrated into `Members` by `setup()` **only if Members is empty**.
- Extra columns you add yourself (notes, colours, formulas) are ignored and never touched.

### `setup()` — safe to run any time

Run from the Apps Script editor after pasting a new Code.gs. It is **non-destructive and idempotent**:

1. Missing tab → created with headers. Existing tab → **left as is**.
2. Empty tab → header row written.
3. Missing required/optional column → **appended to the right**. Existing columns are never renamed, reordered or deleted.
4. Backfill: defaults written **only into blank cells** of rows that have a key (e.g. blank `Status` → `Upcoming`, blank `TourStatus` → `Pending`). Filled cells are never overwritten; done cell-by-cell so formulas elsewhere survive.
5. Dropdown validation added with `allowInvalid=true` (odd legacy values are flagged, not rejected).
6. Writes a one-line summary to `AuditLog` (category `Schema`) when something changed. Running it twice changes nothing the second time.

Even without running `setup()`, the app keeps working on an old sheet: optional columns read as blank, and `completeTour` adds its own columns on first use.

**Adding a new column in future:** add it to `OPTIONAL_HEADERS` (and to `BACKFILL` if it needs a default), read it in the relevant `read*_()` function, then re-run `setup()`. Only put it in `HEADERS` if the app cannot work without it.

## 4. Backend API (`doPost`)

Request body: `{ action, payload, idToken, userEmail, timestamp }`. Response: `{ ok: true, data }` or `{ ok: false, error: { code, message } }`.

Every request: body size cap → local ID-token precheck → Google tokeninfo verification (cached until the token expires, ≤ 1 h) → `userEmail` must match token → caller must be in `Members` → rate limit (60/min/user).

| Action | Who | What | Audit category |
|---|---|---|---|
| `session` | any member | Returns user, role, tourStatus, language (`en`/`hi`), member groups, filtered itinerary and recent notifications, opaque `pushId`, `myTravel` (only rows whose Email or FamilyEmails includes the caller, without the Email field), `familyContact`, `myRoom` (`{ stay, room }` for the caller only, or `null`) (+ full logistics, members with Stay/Room, known groups, group catalog and stay catalog for admins). Guests never receive other members' rooms. A guest's session still loads if Logistics is missing. PushStatus and sender details are Admin-only. | — |
| `updateEvent` | Admin | Set event status; `Live` triggers OneSignal push to all current Members when Group is blank, or to matching group members only. It does not target unrelated/stale OneSignal subscriptions. Each announcement is logged in `Notifications` even if push fails. Push opens the app directly to Notifications without the welcome overlay. | Event |
| `broadcastNotification` | Admin | Send a standalone title and message to all current members (no groups selected) or the union of selected active groups. The notification and audit entry are recorded even when OneSignal delivery fails. The optional WhatsApp handoff includes the title and body, but not audience labels. | Event |
| `updatePickup` | Admin | Set PickupStatus. | Logistics |
| `updateDropoff` | Admin | Set DropStatus (`Pending`/`Dropped Off`); adds the column on first use. | Logistics |
| `updateLogistics` | Admin | Edit a travel row (`id`, `name` required). **Only keys present in the payload are written**, so free-text times the form can't show are never wiped; statuses untouched. Returns `changed`; no-op edits aren't audited. | Logistics |
| `addEvent` | Admin | Append an itinerary row: `title`, `day` required (the app sends the date picker's value as "Sat, Jan 23"); `time`, `location`, `mapLink`, and selected `groups` optional. Groups must be in the active catalog. `mapLink` must be an https Google Maps link (allow-listed on both server and client, since it becomes an href). Always starts `Upcoming` (no push). Next EventID = highest number + 1. Written in the sheet's own column order. | Event |
| `updateEventGroup` | Admin | Set a ceremony's audience with selected `groups`; blank means everyone. Only catalog labels are accepted; an archived label may remain on its existing assignment or be removed. Stale titles are rejected. | Event |
| `deleteEvent` | Admin | Delete an itinerary row: `eventId` required, `title` optional but sent by the app (must match, else `CONFLICT`, so a stale screen can't delete a renumbered event). Numeric IDs of rows **below** shift down by one (deleting 3: 4→3, 5→4) so the next `addEvent` continues the sequence. If a shift would collide with an ID that stays (hand-edited, out-of-order sheet), the row is deleted and no IDs change. Older AuditLog lines keep the old IDs, and the deletion audit line lists every `from→to`. | Event |
| `addPickup` | Admin | Append a Logistics row: `name` required; `members` (1–500), `contact` (phone chars), `arrival`/`departure` (`yyyy-MM-ddTHH:mm`, sheet time zone, departure ≥ arrival), `mode`, `email`, `pickupStatus` optional. Next ID keeps the prefix (`G7` → `G8`). | Logistics |
| `addMember` | Admin | Add email with role (`Admin`/`Atithi`; `Viewer` accepted and stored as `Atithi`) and optional selected `groups`. Groups must be in the active catalog. | Admin Management |
| `listFormResponses` | Admin | Newest-first (last 200 rows) form sign-ups that still have at least one email not in `Members` **or** whose travel plan is not yet in Logistics (repeat responses from an onboarded email), with counts of hidden (already onboarded / no valid email) rows. Reports `configured:false` if the tab is missing. | — |
| `onboardFormResponse` | Admin | `row` (sheet row) + `email` (primary email, checked against that row, else `CONFLICT`). Adds the primary and every family email (comma/semicolon/space separated, validated, deduplicated, max 30) as `Atithi` in the optional `groups` the admin picked for that entry (validated like `addMember`; omit it and they join **every Active group**, first 10 if more, with a warning), skipping existing members (whose groups are untouched), and creates a Logistics row (Pending pick-up/drop, linked by Email, `FormResponse` = the response Timestamp, `FamilyEmails` = the family emails) unless that response was already recorded (same `FormResponse`, or same Email + family name + arrival + departure). A guest's several responses each get their own travel row. Dates accept `dd/MM/yyyy[ HH:mm]`, ISO, or sheet dates; unusable numbers/phones/dates are blanked and returned as `warnings` rather than failing. Idempotent. Returns `result`, `members`, `logistics`, `formResponses`. | Admin Management + Logistics |
| `updateMemberGroups` | Admin | Replace a member's group labels. Labels are case-insensitive for matching; up to 10 labels, 30 characters each. Existing archived assignments may be retained or removed, but cannot be newly assigned. | Admin Management |
| `addGroup` / `archiveGroup` | Admin | Add a label or archive an active label. Labels cannot be renamed; archiving preserves existing assignments and removes the label from new-assignment pickers. | Admin Management |
| `addStay` / `archiveStay` | Admin | Add a place of stay or archive it. Labels follow the group rules (≤30 chars, no commas, never renamed). Archiving keeps current rooms but blocks new assignments there. | Rooms |
| `assignRoom` | Admin | `stay` (active Stays label), `room` (≤20 chars, no `< > " \``) and `emails` (1–30 members). Assigns or moves every listed member to that room; several members may share one room. One audit line per changed member, including the previous room. | Rooms |
| `clearRoom` | Admin | Remove a member's Stay/Room. No-op (not audited) if they had none. | Rooms |
| `updateMemberRole` | Admin | Change role (can't change own; can't remove last admin). | Admin Management |
| `incrementGiftCount` | Admin | Increment a Logistics family's `GiftCount` by one. Maximum is `MAX_GUESTS_PER_PARTY`; increments are locked, audited, and return the updated logistics list. The Gift tab requires confirmation before incrementing. | Logistics |
| `decrementGiftCount` | Admin | Decrement a Logistics family's `GiftCount` by one, rejected when it is already `0`. Confirmed in the Gift tab and audited. | Logistics |
| `removeMember` | Admin | Remove (can't remove self or last admin). | Admin Management |
| `addAdmin` / `removeAdmin` | Admin | Back-compat aliases. | Admin Management |
| `completeTour` | any member | `status: Completed/Skipped`; only the caller's own row; recorded once. | Onboarding |
| `clearNotifications` | any member | Set the caller's `NotificationsClearedAt` timestamp, hiding existing notices for that member across devices without deleting shared history. | — |
| `updateLanguage` | any member | Set only the caller's `Members.Language` preference to `en` or `hi`. Sheet records remain English; this affects frontend view rendering only and is not audited. | — |

**Family contact for guests.** Set Script Properties `FAMILY_CONTACT_NAME` and `FAMILY_CONTACT_PHONE` (e.g. `+91 98765 43210`) to show a "Plans changed? Call …" button on every guest's My travel tab. Kept out of the repo on purpose; unset → the button is hidden.

**Groups and announcement history.** The `Groups` tab is the label catalog (`Label`, `Status`); `setup()` creates it and seeds active labels from existing member/event assignments. The Members & Access screen lets admins add labels or archive them (labels are never renamed). Assignment controls are checkbox multi-selects; archived assignments remain visible and removable, but the backend rejects new assignments to archived or unknown labels. The sheet stores group names comma-separated; matching is case-insensitive, labels cannot contain commas, and blank audiences mean everyone currently on the `Members` list. The backend filters guest sessions to everyone-events/notices plus matching groups; the frontend rechecks audiences before rendering as defense in depth. The backend remains the privacy boundary, so publish the latest `Code.gs` as a new Apps Script deployment version after backend changes. Admins can see all. Pushes target current member devices using an HMAC-derived opaque external ID, not email addresses, so removed members' stale subscriptions are excluded. Duplicate member rows produce one target ID per normalized email. `setup()` creates the `PUSH_ID_SECRET` Script Property; never copy it into the frontend or repository. Each device must open the updated app once while signed in before targeted pushes can reach it. The `Notifications` tab records Event Control announcements and standalone Admin Broadcasts, including a generic `Failed` status on delivery failure; provider diagnostics and alias IDs are not returned to the app or written to Notifications, AuditLog, or Apps Script execution logs. Messages sent directly in the OneSignal dashboard and delivery receipts cannot be captured here. Clear is per member/device-synced and does not delete the shared notification rows. Session history shows up to 50 newest announcements (reading up to the latest 100 from the sheet).

**Admins don't need access to the Sheet.** The web app runs *Execute as: Me*, so every read/write happens as the script owner after the checks above. Only organisers who want to look at the raw data need the Sheet shared with them.

**AuditLog size.** Google Sheets currently allows up to 20 million cells or 100 MB per spreadsheet ([Google's limits](https://support.google.com/drive/answer/37603?hl=en)). This is a workbook-wide cell limit, not an independent row allowance for each tab. With four AuditLog columns, 5 million rows (including the header) is only a theoretical upper bound if no other cells used the workbook; the actual capacity is lower because all tabs count. `appendRow` grows the tab automatically while capacity remains. There is no automatic rollover and no FIFO rewrite: when the workbook cannot grow, the append fails. Since audit writes occur after some business-data writes, the requested operation may have changed its sheet before the API reports failure. Monitor workbook size and archive older rows to a separate spreadsheet before reaching the cap; moving rows to another tab in the same workbook does not free workbook cell capacity. Automated rollover to a separate spreadsheet is not implemented.

Mutations run under a script lock, re-check the admin role inside the lock, and write to `AuditLog` with the admin's email and timestamp. Cell writes go through `safeCell_` (blocks `=`, `+`, `-`, `@` formula injection).

**Adding an action:** add a function to `ACTIONS_` (admin) or `MEMBER_ACTIONS_` (self-service), validate inputs with `requireString_`/`requireOneOf_`/`requireEmail_`, call `writeAudit_`, add a backend test, and call it from `app.js` via `Api.post('name', payload)`.

## 5. Frontend modules (`app.js`)

- `Store`: state plus localStorage cache (no tokens ever stored there; the ID token lives in sessionStorage only).
- `Auth`: GIS sign-in, gate screen, "Access not granted" screen, sign-out.
- `Api`: POST with timeout, retries and error mapping.
- `Push`: OneSignal init, the "Turn on Notifications" banner, and `OneSignal.login()` with the backend-issued opaque member ID for group-targeted delivery. Event push URLs include `?open=notifications`; on that route the app opens Notifications directly and skips the welcome and first-use tour overlays.
- `WhatsApp`: builds the `*bold*` broadcast message and the `api.whatsapp.com/send` URL. Travel-card chat links use the stored phone number; numbers without `+` default to `+91`. The icon is a small inline SVG without a decorative circle.
- `Install`: native install prompt where the browser offers one, otherwise a step-by-step guide (iOS Safari, Android Chrome, desktop, and in-app browsers like WhatsApp which must "Open in browser" first). Available from the 📲 banner and the profile menu. After a native prompt is accepted, the banner stays visible with a pending message until the browser fires `appinstalled`; it then confirms the configured `EVENT_NAME` and disappears after five seconds (or can be dismissed sooner). Browsers that do not emit `appinstalled` cannot provide automatic confirmation for manual home-screen installation. **Shareable install link:** `<site>/?install=1` (admins: profile → "Copy the install link for guests") opens the guide even if the banner was dismissed; the query is then stripped from the URL. Browsers only allow the native prompt after a tap, so the link opens the guide rather than installing silently. The installed app's name comes from `EVENT_NAME` (or `APP_SHORT_NAME` if set) in `config.js`. Phones read it from `manifest.json` and the `apple-mobile-web-app-title` meta *before* any JS runs, so after changing it run `npm run sync:config` (copies it into both files and `<title>`; `npm test` fails if they drift), then bump `CACHE_VERSION`. Already-installed apps keep their old name until reinstalled (Android may update it on its own after a few days).
- `AppUpdate`: reuses the existing scope registration created by the combined app-shell/OneSignal worker, creating a bare registration only when none exists. This prevents the app and OneSignal script URLs from repeatedly replacing each other. It checks that registration immediately, every 30 minutes while the app remains open, and whenever the page returns to the foreground. When an already-controlled page receives a replacement worker, the app shows **App updated — Reload** and attempts a reload after 30 seconds. Automatic reload waits while a request, modal, tour, welcome screen, or editable control is active, retrying once per second until it is safe. All controller changes during the page lifetime of a fresh install are ignored, avoiding false update prompts while the combined worker establishes control. Closing and reopening the app naturally loads the active worker's current shell.
- `Toast`, `Modal`, `Festive` (petal shower): UI helpers.
- **Welcome**: Ganesh Vandana splash (ॐ, ॥ श्री गणेशाय नमः ॥, the Vakratunda shloka with its meaning, then "स्वागतम्, <name> ji" with falling petals). Shown on every sign-in and every time the app is opened/reloaded (not on background syncs); tap/Esc to skip; respects `prefers-reduced-motion`.
- **Tour**: role-specific spotlight walkthrough. Atithis visit Schedule, Notifications and My travel; Atithis with an assigned room also visit Rooms. Admins visit Schedule, Notifications (plus the 📣 Announce button), Event Control, Pick & Drop, Members & Access, and Rooms. Each step switches to its tab, then highlights a stable screen section or empty-state fallback. The tour explains actions without activating controls or requesting notification permission. It starts only when `tourStatus` is `Pending`/blank. Skip/Escape records `Skipped`; Finish records `Completed`. The `completeTour` response must succeed before the tour closes or stores a local completion marker; failure shows the existing error toast and allows retry. Replay from the profile uses the current role and does not write another outcome. Sign-out/identity change cancels without submitting a completion request.
- **Nudges**: when an event newly turns Live during a session, a warm toast ("🪔 … has begun — please join us!") appears with a petal shower. Together with the notifications banner, the install prompt and the Maps links, these are the guest nudges.
- `Views` / `ScheduleParts`: the screens — Schedule; guest **My Travel** (own pick-up & drop + family contact); **Notifications** for all members (admins get an All/Notes/Event alerts filter and a floating **📣 Announce** button that opens the broadcast composer in a modal; the draft survives closing and background refreshes); **Rooms** (guests: their own place of stay and room only, tab hidden until assigned; admins: places-of-stay registry, room search, per-stay room tiles with occupancy, multi-member assignment modal, room details with Move/Remove, and an unassigned-members list); **Pick & Drop** (one list with a Pick-ups/Drops toggle, sorted by arrival or departure time, per-row ✎ edit), Event Control and Members. Bottom nav includes Notifications for both roles. Schedule location links navigate in the current browsing context so iOS Safari and installed iOS PWAs can hand Google Maps short links to the Maps app without leaving a blank popup behind. Event Control cards are collapsed by default while keeping the schedule, title, location, audience, and status visible; expanding reveals actions and audience controls with consistent horizontal spacing, and open cards remain open through rerenders. The Members screen presents collapsible Group labels and New access / Invite a member cards, plus a distinct member search card. Group labels start open while empty; Invite a member starts collapsed; both disclosure states remain open or closed through rerenders. Search filters from the first character and partially matches email addresses only; it reports the filtered/total count and provides a Clear action. Each member's group editor is collapsed by default with its saved assignment count, while role and removal controls stay visible. Open group editors remain open through pending-state rerenders and temporary search filtering. `Data` handles sync (polls every `REFRESH_INTERVAL_MS` ±20% jitter, minimum 15 s, only while visible and online); `Actions` handles admin mutations. User-triggered backend requests show an accessible spinner/disabled state on their initiating button, or an adjacent accessible progress indicator for select-driven changes. Explicit refresh/sign-in retain their loading presentation; automatic/background polling does not show the global sync indicator or flash mutation controls.
- **Header title**: the full `EVENT_NAME` is shown; if it is wider than the header it glides left and back (`.marquee`, shift set via CSSOM). With reduced motion it wraps instead.

Event wording: `EVENT_NAME`, `EVENT_DATES`, `EVENT_BLESSING` and `EVENT_HOSTS` in `config.js`.

## 6. Security: what is public and why that's OK

The site and `config.js` are public. That's fine because:

- **Apps Script URL, Google Client ID and OneSignal App ID** are public identifiers by design; every browser must see them. They grant nothing on their own.
- The real protection is **server-side**: every request needs a valid Google ID token for *your* Client ID, and the email must be in `Members`. Admin actions also need `Role=Admin`.
- **Secrets** (`ONESIGNAL_REST_API_KEY`) live only in Apps Script **Script Properties**. Never put them in the repo.

Checklist:

- Google Cloud → OAuth client → **Authorized JavaScript origins** = only your `https://<user>.github.io` origin.
- OneSignal → Settings → Push & In-App → Web: integration **Custom Code**, Site URL = `https://<user>.github.io` (origin only). **Push** gotcha: with *Typical Site*, the dashboard's service-worker settings (`/OneSignalSDKWorker.js`, scope `/`) override `serviceWorkerPath` in `app.js`. That file 404s on a GitHub Pages project site, so nobody can subscribe and the API answers "All included players are not subscribed". You can check what OneSignal will use at `https://api.onesignal.com/sync/<appId>/web?callback=x` (`integration.kind` should be `custom`).
- Keep the Sheet itself private (share only with organisers).
- Deploy the web app as *Execute as: Me*, *Access: Anyone*.
- Before committing, run: `grep -rn "REST_API_KEY\|private_key\|secret" --exclude-dir=node_modules .`

**CSP (in `index.html`).** No wildcard hosts and no `'unsafe-inline'` anywhere. Google profile photos are limited to `lh3`–`lh6.googleusercontent.com` (also enforced by `safePicture`), and OneSignal to `onesignal.com`/`api.onesignal.com`. **`script-src` must include `https://api.onesignal.com`**: OneSignal v16 loads its app config by JSONP from `api.onesignal.com/sync/<appId>/web`; without it `OneSignal.init` never resolves and no device can subscribe. If init fails or takes longer than 15 s, the banner shows **Retry** (reloads the page) instead of "Loading…". Never write `style="…"` in markup: set dynamic styles through the CSSOM (`el.style.x = …`), e.g. progress bars use `data-progress` + `applyProgressWidths()`. The e2e test fails on any CSP violation. If a real OneSignal/Google prompt ever renders unstyled in production, check the browser console for a `style-src` violation before loosening the policy. The service worker only accepts `postMessage` from its own origin.

## 7. Run, test, deploy

```bash
npm install
npm run build:css     # after any class/style change
npm run sync:config   # after changing EVENT_NAME / APP_SHORT_NAME in config.js
npm test              # backend unit tests (Code.gs in a Node sandbox)
npm run test:e2e      # Playwright smoke test against a mocked backend
npx serve .           # local preview
```

Deploy:

1. Push to GitHub, then Settings → Pages → branch root.
2. In Apps Script: paste `Code.gs` → set Script Properties → run `setup()` (optional, once: `migrateViewerToAtithi()` relabels legacy `Viewer` role cells) → Deploy → **Manage deployments → edit → New version** (keeps the same URL).
3. **Bump `CACHE_VERSION` in `service-worker.js`** whenever a shell file changes, otherwise installed phones keep the old version. Add any new static asset to `APP_SHELL`.

## 8. Capacity and Apps Script quotas

Apps Script **execution count** and `UrlFetchApp.fetch()` quota are separate. Each web-app request (including each `session` poll) is an execution. A `UrlFetch` is an outbound request made by Apps Script, such as token verification at Google's `tokeninfo` endpoint or sending a push through OneSignal; a poll is not itself a UrlFetch call. Google lists no general daily execution-count cap for web-app requests. Current listed execution limits include **6 min per execution**, **30 simultaneous executions per user** (the script owner here), and **1,000 simultaneous executions per script**. The daily UrlFetch quota is **20,000 for consumer accounts** and **100,000 for Workspace**; quotas are per user and reset 24 hours after the first request. Google can change quotas without notice ([official quotas](https://developers.google.com/apps-script/guides/services/quotas)).

At the current `REFRESH_INTERVAL_MS` of 60 seconds, one device active and visible for 10 hours polls about 600 times. For 500 active users/devices, the rough estimate is:

| Measure | Estimated volume | Limit / interpretation |
|---|---:|---|
| `session` polls / web-app executions | 500 × 10 × 60 = **~300,000/day** (~8.3/sec average) | No published general daily web-app execution cap. This is still traffic to the script and may create concurrency/latency pressure. |
| Token-verification UrlFetch | **~5,000–5,500/day** (about 10–11 tokens per user over 10 hours) | 20,000/day consumer; 100,000/day Workspace. Successful token verification is cached until expiry (up to about 1 hour); cache eviction may add calls. |
| OneSignal UrlFetch | One per push send, not per recipient | Counts against the same UrlFetch daily quota. |
| Simultaneous executions | At ~8.3 requests/sec, ~8 running if each takes 1 second on average | 30 simultaneous per script owner; bursts and slow requests can raise this. Sustained average duration above ~3.6 seconds at this request rate would exceed 30 concurrent executions (Little's Law approximation). |
| App per-member rate limit | About 1 poll/minute, plus user actions | 60 requests/minute/member. |

These estimates assume one device per user and a visible, online app; additional tabs/devices increase request volume. The app polls only while visible and online, and adds ±20% interval jitter, so real counts and request peaks vary. At a 2-minute interval, the 500-user estimate falls to ~150,000 session executions/day; at 5 minutes, ~60,000. Longer intervals delay non-push data refreshes; push announcements remain separate. The 30-second itinerary cache reduces sheet reads but does not remove the web-app execution for a poll. For a 500-user event, load-test the deployed Apps Script and monitor Apps Script → **Executions** for runtime, failures, and concurrent runs rather than treating the estimate as a capacity guarantee.

## 9. Decommissioning after the event

Do these in order (each step is reversible until the last):

1. **Export the data**: File → Download → `.xlsx` of the Sheet (Itinerary, Logistics, Members, AuditLog). Logistics holds phone numbers and emails, so keep the export private or delete it later.
2. **Say goodbye (optional)**: mark all ceremonies *Completed* — guests see the "Dhanyavaad!" card — and send a last WhatsApp note.
3. **Stop the backend**: Apps Script → Deploy → Manage deployments → **Archive** the web app. Every call now fails, so the app stops at the sign-in screen.
4. **Remove the secret**: Project Settings → Script Properties → delete `ONESIGNAL_REST_API_KEY` (and the family-contact properties). Then OneSignal → Settings → Keys & IDs → **rotate/revoke the REST API key**.
5. **OneSignal**: Settings → *Delete app* (removes all subscriber tokens). Guests' browsers simply stop receiving pushes.
6. **Google sign-in**: Google Cloud Console → APIs & Services → Credentials → delete the OAuth client (or the whole project). Optionally revoke the script's access at myaccount.google.com → Security → Third-party access.
7. **Website**: GitHub → Settings → Pages → *Unpublish*/set Source to None, then Settings → General → **Change visibility → Private** (or archive). Installed home-screen icons will show an offline/empty app; guests can long-press → remove.
8. **The Sheet**: unshare it from co-organisers; after you have the export, delete it (or keep it private as a keepsake). Remove `AuditLog` rows that you don't need.
9. **Last check**: open the site URL in a private window (should 404) and run `testPush()` (should fail) to confirm everything is off.

## 10. Theme / UX conventions

- Palette: marigold (primary), sindoor/maroon (accent, headings), haldi (highlights), ivory background.
- Fonts: Yatra One (display, Devanagari) and Poppins (body), self-hosted.
- Mobile-first, bottom nav, 44px+ touch targets, visible focus rings, ARIA live regions for toasts, reduced-motion support.
- Copy tone: warm, hosting-guests ("ji", "Welcome", "We're so glad you're here").

## 11. Changelog
- **v1.8.25** Itinerary sheet data can now provide optional `HindiTitle` and `HindiLocation` columns. Hindi profile mode uses those values in viewer-facing schedule/live/up-next text, with English `Title`/`Location` fallbacks when blank. Admin add-ceremony forms collect both Hindi fields; profile language changes show the existing mutation spinner before the success toast. Cache `v1.8.25`.
- **v1.8.24** Hindi language mode now translates app-authored page descriptions and common controls across Schedule, travel, rooms, notices and member views. Most Sheet-derived names and notice text remain unchanged. Cache `v1.8.24`.
- **v1.8.23** Hindi language mode now translates tab/page headings, including Schedule, Notices, Event Control, Pick & Drop, My Travel, Members, Rooms and My Room. Cache `v1.8.23`.
- **v1.8.22** Hindi language mode now includes the welcome splash and the complete role-specific guided tour. Tour titles, body copy and controls use the same frontend dictionary and English fallback. Cache `v1.8.22`.
- **v1.8.21** Added an English/Hindi profile language switch. `Members.Language` is an optional additive sheet column (`en` default); `updateLanguage` changes only the caller's preference. Frontend UI copy uses a curated key-based dictionary with English fallback, while all Sheet-sourced event, travel, name and notice data remains English. Cache `v1.8.21`.
- **v1.8.20** Gift progress distinguishes unique families gifted from the extra-gift total: the first pill shows family count, while the remaining pill shows ungifted families.
- **v1.8.19** WhatsApp is a text-sized chat icon beside the phone number, matching the scale of the phone icon.
- **v1.8.18** Gift mode hides travel-card WhatsApp chat icons. The remaining WhatsApp icon is slightly larger and uses a cleaner WhatsApp glyph.
- **v1.8.17** Gift progress totals one unit per family by default, while extra gifts increase both the given total and the required target. A family with two gifts contributes two units but remains one gifted family.
- **v1.8.16** WhatsApp phone links preserve a leading `+`; otherwise they prepend `+91` to the digit-only number.
- **v1.8.15** Travel-card WhatsApp icons are smaller inline icons without a circle, and numbers without a `+` prefix default to India (`+91`) in the `wa.me` link. Gift mode now treats one gift as the default for each Logistics family; extra gifts increase the actual given total, and the post-gift action reads **Gift one more**.

- **v1.8.5** Warm “reading mode” tint: a fixed click-through `#warm-tint` multiply overlay (always on; off for print/forced-colors). Members: optional `Name` column, saved once from the verified Google token at a member’s first sign-in (set-once, never overwritten, best-effort, not audited); shown on the admin member card before “Added by” and searchable. Needs an Apps Script redeploy (run `setup()`). Cache `v1.8.5`.
- **v1.8.14** Travel cards keep the one-tap phone call link and add a 44px WhatsApp chat icon. The chat link uses digits from the stored phone number in `https://wa.me/<digits>`, opens in a new tab and includes accessible labeling.
- **v1.8.13** The Gift mode is read through existing Logistics families only: “Add a guest’s travel” is hidden while Gift is selected and remains available in Pick-up and Drop.
- **v1.8.12** Gift progress counts gifts given, not just affected family cards: actual progress is the sum of all `GiftCount` values; the target is the sum of family `Members` counts (blank/invalid counts contribute one family). A card with multiple gifts can therefore contribute multiple units.
- **v1.8.11** Gift cards: removed Edit in Gift mode; **Gift One** increments and a smaller **Remove one** button decrements a family gift count. Not-yet-given cards use the haldi yellow palette; given cards use the mehndi green palette and a quieter `Gift One` control.
- **v1.8.10** Replaced member-level return-gift tracking with family-level `Logistics.GiftCount`. Pick & Drop gains a middle **Gift** mode; `Not Yet · 0` is initial and **One Gift Given** confirms and increments the count once per tap. Run `setup()` to add/backfill the column.
- **v1.8.8** Family members see their family's travel: new optional `Logistics.FamilyEmails` (comma-separated) is filled from the form's family emails on onboarding, and `session.myTravel` matches a guest's email against both `Email` and `FamilyEmails`. Existing rows can be filled by hand in the Sheet. Admins see the linked emails on each travel card; guests never see other emails.
- **v1.8.7** Guest sign-ups: repeat form responses from an already-onboarded email are no longer hidden; each response's travel plan is added to Logistics once (tracked by new optional `Logistics.FormResponse`, plus email + family name + arrival + departure matching for older rows). Sheet change is additive only; run `setup()` or onboard once to add the column.
- **v1.8.6** Members: Group labels and New access / Invite a member are collapsible cards with preserved disclosure state. The admin Notifications Announce FAB is slightly smaller and raised above the bottom navigation. Cache `v1.8.6`.
- **v1.8.4** Rooms: the admin’s own room card moves to the bottom of the Rooms tab (after “Without a room”). The admin’s room card says “My Place of Stay” (Atithis see “Place of Stay”) and omits the “Need help with your room?” line (Atithis still see it). Cache `v1.8.4`.
- **v1.8.3** Rooms: Atithis see the tab and page as “My Room”; “My Travel” is now “My Travel”. Admins who have a room see their own My Room card at the top of the Rooms tab. The global “Assign a room” button is removed; rooms are assigned from each member’s Assign button. Cache `v1.8.3`.
- **v1.8.2** Rooms: the “Places of stay” label/add card at the top is collapsible (▾ header showing how many are added). It starts open only while no place exists and keeps its state across refreshes. Cache `v1.8.2`.
- **v1.8.1** Rooms: places of stay and Google Form sign-ups get the highlighted card style; “Without a room” is always expanded. Admin Notices no longer show push-failure chips or per-notice “Failed” text (the failure is still stored in the sheet). Cache `v1.8.1`.
- **v1.8.0** The admin Broadcast tab is replaced by a floating **📣 Announce** button on Notifications (composer opens in a modal; draft kept). Admin Notifications gain an All/Notes/Event alerts filter. New **Rooms** tab: a `Stays` place-of-stay registry plus optional `Stay`/`Room` columns on `Members` (non-destructive; `setup()` adds them). Admins assign several members to one room at once, move or remove occupants and search rooms; guests see only their own room. New audited actions `addStay`, `archiveStay`, `assignRoom`, `clearRoom` (category `Rooms`); session adds `myRoom` (+ `stayCatalog` for admins).
- **v1.7.16** Guest sign-up onboarding assigns newly added members to every Active group by default. Each sign-up has an "Add to groups" picker (all Active groups ticked) the admin can trim before onboarding; existing members' groups are untouched and archived groups are never assigned. The confirm prompt lists the groups.
- **v1.7.15** Members & Access gained a **Guest sign-ups** card: admins load Google Form responses (read-only `Form Responses 1` tab) and onboard a whole family in one tap — primary + family emails become Atithi members and a travel plan is created, with data warnings shown and every write audited. New actions `listFormResponses` / `onboardFormResponse`; no sheet schema change.
- **v1.7.14** Notifications view now sorts announcements by timestamp, newest first and oldest last, regardless of backend row order. No backend change.
- **v1.7.13** Rebuilt the Tailwind stylesheet so expanded Event Control actions apply their intended left/right spacing instead of touching the card edges.
- **v1.7.12** Event Control ceremonies now use collapsed cards that retain essential schedule, audience, and status details while hiding actions until expanded; open cards survive rerenders. PWA update checks now reuse the combined OneSignal registration and suppress all fresh-install controller changes, preventing recurring false update/reload cycles.
- **v1.7.11** Member search now filters by partial email address from the first character and ignores role and group text.
- **v1.7.10** Installed apps now check for new service workers on registration, every 30 minutes, and when returning to the foreground. Replacement workers show an **App updated — Reload** card and safely auto-reload after 30 seconds once active work is clear. Members & Access now has a distinct search card with result count/Clear action and collapsed per-member group editors.
- **v1.7.7** Added the Admin-only standalone Broadcast tab for group-targeted/all-member push announcements with Notifications history, AuditLog entries, and an optional WhatsApp handoff. Documented the distinction between web-app executions and UrlFetch quota, including a 500-user/10-hour capacity estimate.
- **v1.7.8** Deduplicated OneSignal recipient aliases from duplicate Members rows and replaced raw provider errors with a generic failed status in app responses, Notifications, and AuditLog.
- **v1.7.9** Separated the new-member invitation flow into a clearly labelled access card and made schedule map links use same-context navigation for reliable Google Maps handoff on iOS Safari and installed iOS PWAs.
- **v1.7.6** Native install prompt no longer hides the install banner merely because the user accepted the prompt. The app waits for the browser's `appinstalled` confirmation, displays the configured event name, and then hides the confirmation after five seconds.
- **v1.7.5** OneSignal event-notification clicks open Notifications directly and skip welcome/tour overlays. Atithi notices are projected to public fields only; push failure details and sender metadata remain Admin-only. Clarified the current spreadsheet cell limit and the lack of automatic AuditLog rollover.
- **v1.7.4** Atithi sessions recheck group audiences in the browser before rendering schedules and announcements, as defense in depth for everyone-or-matching-group visibility. Backend filtering remains authoritative.
- **v1.7.3** Role-specific guided tours now visit each Atithi/Admin tab, use stable empty-state targets, and never activate controls. Completion waits for the backend response and can be retried after failure; profile replay uses the current role. User-triggered mutations show per-control loading feedback while background refresh stays quiet.
- **v1.7.0** Group audiences and announcement history: optional `Itinerary.Group` and `Members.Groups` labels filter guest schedules; blank event group means all current Members. `Notifications` logs Event Control Live announcements and provides per-member clearing across devices. OneSignal targeting uses HMAC-derived opaque external IDs (`PUSH_ID_SECRET` is created by `setup()`), excluding removed-member subscriptions; devices must open the updated app once before targeted pushes can reach them. Offline cache excludes group-restricted events as of its last sync and expires after 15 minutes; group changes made while offline cannot be learned until the device reconnects. Added admin group controls, a shared Notifications tab, and tests/docs. Dashboard-originated OneSignal sends and delivery receipts are not captured.
- **v1.7.2** Completed predefined group labels: added the admin group catalog UI, checkbox multi-selects for member and ceremony audiences, and server-side checks that assignments use active labels. Archiving preserves existing assignments while blocking new ones; added backend and browser regression coverage.
- **v1.0** Itinerary, Logistics, Admins, AuditLog; GIS login; OneSignal; WhatsApp broadcast.
- **v1.1** Mandatory login; `Members` tab with Admin/Viewer roles; Members management tab; hardened backend (token verify, rate limit, locks, injection guard).
- **v1.2** Festive Hindu celebration theme and professional UX pass.
- **v1.3** Ganesh Vandana welcome splash, warm nudges, one-time guided tour tracked in `Members.TourStatus`; non-destructive `setup()` with column append and blank-only backfill; this guide.
- **v1.3.1** SonarJS static-analysis cleanup (0 issues): split `doPost` into `authenticate_` / `resolveAction_` / `runLocked_`, split `render()` and `loadSession()` into helpers, removed nested ternaries/templates, crypto-based randomness for petals, linear-time base-path parsing, explicit NaN-safe token expiry check. No behaviour change.
- **v1.3.2** Second Sonar/unicorn pass: `node:` imports, `replaceAll`/`codePointAt`/`dataset`/`Set.has`, braces on one-line loops in tests, locale-aware sort; CSP wildcards removed; service-worker message origin check; offline banner is an `<output>` element.
- **v1.3.3** IDE-inspection cleanup (0 IntelliJ/Sonar issues): removed `'unsafe-inline'` from `style-src` (progress bars via CSSOM), explicit `void` on fire-and-forget promises, `types/globals.d.ts` + `@types/node` dev dependency for type hints, `icon-80.png` header logo, Tailwind at-rule suppressions, e2e uses `@playwright/test` (the declared dependency).
- **v1.5.0** **Pick & Drop**: departure drops tracked like pick-ups (`DropStatus`), admins can edit any travel row (`updateLogistics`, partial updates only), rows sorted by time. Guests get a **My Travel** tab with only their own rows (linked by the new `Logistics.Email`) and a call button for the family contact (Script Properties). Welcome splash now plays on every sign-in/app open. Full event name in the header (gliding marquee when long); manifest/home-screen name updated. Install guide + shareable `?install=1` link. Polling jitter to spread Apps Script load. Docs: capacity/quota maths and a decommissioning checklist. Run `setup()` once to add the new columns (optional; actions add them on first use).
- **v1.5.2** The notification banner only hides once OneSignal has really registered the device (subscription id present), so a failed registration keeps showing "Notify me" instead of looking done.
- **v1.6.1** Event Control: **🗑 Delete ceremony** (`deleteEvent`) with a confirm that warns when the event is Live and how many later ceremonies will be renumbered. Deletes the sheet row and shifts later EventIDs down by one; audited.
- **v1.6.0** Add ceremony: Day is a date picker (opens on tap); location name plus optional Google Maps link, filled by pasting a share link, "Use my current location" or "Find on Google Maps". Tapping a location opens that pin (fallback: search by name), and the WhatsApp broadcast includes it. Travel Mode is a dropdown: Plane, Train, Own Vehicle, Other Vehicle (old free-text values are kept when editing). More space above the header blessing.
- **v1.5.1** Push fix (docs + clearer `testPush()` error): the OneSignal app must use the *Custom Code* integration on GitHub Pages project sites. Installed-app name now fully driven by `config.js` (`EVENT_NAME`, optional `APP_SHORT_NAME`) via `npm run sync:config`, guarded by a test.
- **v1.4.0** Fixed push: CSP `script-src` now allows `https://api.onesignal.com` (OneSignal's JSONP config call was blocked, so init hung on "Loading…" and nobody could subscribe); the banner now shows **Retry** if init fails or times out. Admins can add ceremonies (`addEvent`) and arrivals (`addPickup`) from the app in a modal form, so a background refresh never wipes a draft. Both are locked, validated, written in the sheet's column order and audited. The read-only role is renamed **Atithi** (legacy `Viewer` still works; the dropdown keeps both; optional `migrateViewerToAtithi()`). The "Control" tab is now **Event Control**.
