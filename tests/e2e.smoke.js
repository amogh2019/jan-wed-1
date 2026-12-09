// E2E smoke test with mocked Google Identity, OneSignal and Apps Script backend.
const { chromium } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.argv[2] || path.join(__dirname, '..');
const PORT = 8765;
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
/**
 * Static file server for the app under test.
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function serveStatic(req, res) {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
    res.end(buf);
  });
}
const server = http.createServer(serveStatic).listen(PORT);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (email, name) => `h.${b64({ email, name, aud: 'x.apps.googleusercontent.com', email_verified: true, picture: '', exp: Math.floor(Date.now() / 1000) + 3600 })}.s`;

const GSI_STUB = `window.google = { accounts: { id: {
  initialize(o) { window.__gsiCb = o.callback; },
  renderButton(el) { el.innerHTML = '<button id="fake-gsi">Sign in with Google</button>';
    el.querySelector('button').onclick = () => window.__gsiCb({ credential: window.__nextToken }); },
  prompt() {}, disableAutoSelect() {} } } };`;

const CONFIG = `window.APP_CONFIG = Object.freeze({ EVENT_NAME: 'Test Fest', EVENT_TAGLINE: 'tag',
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/TEST/exec', GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com',
  ONESIGNAL_APP_ID: 'test-onesignal-app', REFRESH_INTERVAL_MS: 600000, REQUEST_TIMEOUT_MS: 5000 });`;

const ONESIGNAL_STUB = `window.__oneSignalLog = [];
window.__pushSubscribedStub = new URLSearchParams(location.search).has('pushOn');
window.OneSignalDeferred = { push(callback) {
  const initialize = () => callback({
    init: async () => {},
    login: async (id) => window.__oneSignalLog.push('login:' + id),
    logout: async () => window.__oneSignalLog.push('logout'),
    Notifications: { permission: window.__pushSubscribedStub, addEventListener() {}, requestPermission: async () => { window.__oneSignalPermissionRequests += 1; } },
    User: { PushSubscription: { id: window.__pushSubscribedStub ? 'registered' : null, optedIn: window.__pushSubscribedStub, addEventListener() {}, optIn: async () => {} } },
  });
  if (new URLSearchParams(location.search).has('delayPush')) window.__releasePushInit = () => { void initialize(); };
  else void initialize();
} };`;

function makeBackend() {
  const members = [
    { email: 'admin@gmail.com', role: 'Admin', addedBy: 'setup()', addedDate: '', tourStatus: 'Completed', groups: [], language: 'en', googleName: 'Host Admin' },
    { email: 'viewer@gmail.com', role: 'Viewer', addedBy: 'admin@gmail.com', addedDate: '', tourStatus: 'Completed', groups: [], language: 'en', name: 'Asha Verma' },
  ];
  const itinerary = [{ id: '1', day: 'Fri', time: '10:00', title: 'Welcome', hindiTitle: 'स्वागत', location: 'Hall', hindiLocation: 'हॉल',
    mapLink: 'https://maps.app.goo.gl/welcome123', status: 'Upcoming', groups: [] }];
  const groupCatalog = [];
  const stayCatalog = [];
  const logistics = [{ id: 'G1', name: 'Verma family', members: '3', contact: '98765 43210', email: 'viewer@gmail.com',
    arrival: '2027-01-22T14:30:00+05:30', departure: '', mode: 'Train', pickupStatus: 'Pending', dropStatus: 'Pending', giftCount: 0 }];
  const familyContact = { name: 'Kaus', phone: '+91 90000 00000' };
  const audit = [];
  const notifications = [{ id: 'n1', at: new Date(Date.now() - 1000).toISOString(), title: 'Live now: Welcome', message: 'Welcome is live', eventId: '1', groups: [], sentBy: 'admin@gmail.com', pushStatus: 'Sent' }];
  const clearedNotifications = new Map();
  const email = (tok) => JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString()).email;
  return {
    audit, members, itinerary, logistics, notifications, groupCatalog, stayCatalog, roomRequests: [], calls: 0, tourCalls: [], broadcastRequests: [],
    expireNext: false, failNextAction: null, failBroadcastPush: false, failEventPush: false,
    ignoreAudienceFilters: false,
    exposeNoticeMetadataToGuests: false,
    onboarded: [],
    formResponses() {
      return {
        configured: true, sheet: 'Form Responses 1', hidden: { onboarded: 1, noEmail: 0 },
        items: [{ row: 5, email: 'rao@gmail.com', name: 'The Rao Family', members: '3', contact: '', mode: 'Flight',
          arrival: '2027-01-20T09:00:00+05:30', departure: '', primaryIsMember: false, hasTravel: false, newCount: 3,
          familyEmails: [{ email: 'a@gmail.com', isMember: false }, { email: 'b@gmail.com', isMember: false }],
          warnings: ['Contact number ignored (not a valid phone number).'] }],
      };
    },
    handle(body) {
      this.calls += 1;
      const me = email(body.idToken);
      if (body.action === 'session' && this.expireNext) {
        this.expireNext = false;
        return { ok: false, code: 'AUTH_EXPIRED', error: 'Your session expired.' };
      }
      const m = members.find((x) => x.email === me);
      if (!m) return { ok: false, code: 'NOT_MEMBER', error: 'This Google account is not on the guest list.' };
      const isAdmin = m.role === 'Admin';
      if (body.action === 'session') {
        if (!m.name && m.googleName) m.name = m.googleName; // the backend saves the verified Google name once
        const myTravel = logistics.filter((g) => g.email === me);
        const myGroups = m.groups || [];
        const matching = (groups) => !groups?.length || groups.some((g) => myGroups.some((mine) => mine.toLowerCase() === g.toLowerCase()));
        const cutoff = clearedNotifications.get(me) || 0;
        const visibleNotifications = notifications.filter((n) =>
          (isAdmin || this.ignoreAudienceFilters || matching(n.groups)) && Date.parse(n.at) > cutoff);
        return { ok: true, data: { email: me, name: me, role: m.role, isAdmin, tourStatus: m.tourStatus, language: m.language || 'en',
          groups: myGroups, knownGroups: [...new Set(members.flatMap((x) => x.groups || []).concat(itinerary.flatMap((x) => x.groups || [])))],
          groupCatalog: isAdmin ? groupCatalog : undefined,
          stayCatalog: isAdmin ? stayCatalog : undefined,
          myRoom: m.room ? { stay: m.stay || '', room: m.room } : null,
          itinerary: isAdmin || this.ignoreAudienceFilters ? itinerary : itinerary.filter((e) => matching(e.groups)),
          notifications: isAdmin || this.exposeNoticeMetadataToGuests
            ? visibleNotifications
            : visibleNotifications.map(({ sentBy, pushStatus, ...n }) => n),
          pushId: `m_${(me === 'viewer@gmail.com' ? 'a' : 'b').repeat(40)}`,
          myTravel, familyContact, ...(isAdmin ? { logistics, members } : {}) } };
      }
      if (body.action === 'updateLanguage') {
        if (!['en', 'hi'].includes(body.payload?.language)) {
          return { ok: false, code: 'BAD_REQUEST', error: 'Invalid language.' };
        }
        m.language = body.payload.language;
        return { ok: true, data: { language: m.language } };
      }
      if (body.action === 'completeTour') { // any member may record their own tour outcome
        this.tourCalls.push(`${me}|${body.payload.status}`);
        if (this.failNextAction === body.action) {
          this.failNextAction = null;
          return { ok: false, code: 'TEST_FAILURE', error: 'Simulated request failure.' };
        }
        if (m.tourStatus === 'Pending') m.tourStatus = body.payload.status;
        return { ok: true, data: { tourStatus: m.tourStatus } };
      }
      if (body.action === 'clearNotifications') {
        clearedNotifications.set(me, Date.now());
        return { ok: true, data: { notifications: [] } };
      }
      if (!isAdmin) return { ok: false, code: 'FORBIDDEN', error: 'You are not authorized to perform admin actions.' };
      const p = body.payload;
      if (this.failNextAction === body.action) {
        this.failNextAction = null;
        return { ok: false, code: 'TEST_FAILURE', error: 'Simulated request failure.' };
      }
      audit.push(`${me}|${body.action}|${JSON.stringify(p)}|${body.timestamp}`);
      const parseGroups = (value) => Array.isArray(value) ? value : (value ? value.split(',').map((x) => x.trim()).filter(Boolean) : []);
      if (body.action === 'addGroup') {
        if (groupCatalog.some((g) => g.label.toLowerCase() === p.label.toLowerCase())) return { ok: false, code: 'CONFLICT', error: 'Group already exists.' };
        groupCatalog.push({ label: p.label, status: 'Active' });
        return { ok: true, data: { groupCatalog } };
      }
      if (body.action === 'archiveGroup') {
        const group = groupCatalog.find((g) => g.label.toLowerCase() === p.label.toLowerCase());
        if (!group) return { ok: false, code: 'NOT_FOUND', error: 'Group not found.' };
        group.status = 'Archived';
        return { ok: true, data: { groupCatalog } };
      }
      if (body.action === 'addStay') {
        if (stayCatalog.some((x) => x.label.toLowerCase() === p.label.toLowerCase())) return { ok: false, code: 'CONFLICT', error: 'Place of stay already exists.' };
        stayCatalog.push({ label: p.label, status: 'Active' });
        return { ok: true, data: { stayCatalog } };
      }
      if (body.action === 'archiveStay') {
        const stay = stayCatalog.find((x) => x.label.toLowerCase() === p.label.toLowerCase());
        if (!stay) return { ok: false, code: 'NOT_FOUND', error: 'Place of stay not found.' };
        stay.status = 'Archived';
        return { ok: true, data: { stayCatalog } };
      }
      if (body.action === 'assignRoom') {
        this.roomRequests.push(p);
        p.emails.forEach((e) => Object.assign(members.find((x) => x.email === e), { stay: p.stay, room: p.room }));
        return { ok: true, data: { members } };
      }
      if (body.action === 'clearRoom') {
        Object.assign(members.find((x) => x.email === p.email), { stay: '', room: '' });
        return { ok: true, data: { members } };
      }
      if (body.action === 'listFormResponses') return { ok: true, data: { formResponses: this.formResponses() } };
      if (body.action === 'onboardFormResponse') {
        this.onboarded.push(`${p.row}|${p.email}`);
        this.onboardGroups = p.groups;
        return { ok: true, data: { result: { added: [p.email], travelId: 'G9', warnings: [] }, members, logistics, formResponses: { ...this.formResponses(), items: [] } } };
      }
      if (body.action === 'addMember') members.push({ email: p.email, role: p.role, addedBy: me, addedDate: '', tourStatus: 'Pending', groups: parseGroups(p.groups) });
      if (body.action === 'updateMemberRole') members.find((x) => x.email === p.email).role = p.role;
      if (body.action === 'removeMember') members.splice(members.findIndex((x) => x.email === p.email), 1);
      if (body.action === 'updateMemberGroups') {
        const member = members.find((x) => x.email === p.email);
        member.groups = parseGroups(p.groups);
        return { ok: true, data: { members } };
      }
      if (body.action === 'updateEventGroup') {
        const event = itinerary.find((x) => x.id === p.eventId);
        event.groups = parseGroups(p.groups);
        return { ok: true, data: { itinerary } };
      }
      if (body.action === 'addEvent') {
        itinerary.push({ id: String(itinerary.length + 1), day: p.day, time: p.time, title: p.title, location: p.location, mapLink: p.mapLink, groups: parseGroups(p.groups), status: 'Upcoming' });
        return { ok: true, data: { itinerary } };
      }
      if (body.action === 'updateEvent') {
        const event = itinerary.find((x) => x.id === p.eventId);
        event.status = p.status;
        const attempted = p.status === 'Live' && p.notify !== false;
        const pushOk = !attempted || !this.failEventPush;
        if (p.status === 'Live' && p.notify !== false) notifications.unshift({
          id: `n${notifications.length + 1}`, at: new Date().toISOString(), title: `Live now: ${event.title}`,
          message: `${event.title} is live`, eventId: event.id, groups: event.groups || [], sentBy: me,
          pushStatus: pushOk ? 'Sent' : 'Failed: Simulated OneSignal failure.',
        });
        return { ok: true, data: { event, push: { attempted, ok: pushOk, error: pushOk ? undefined : 'Simulated OneSignal failure.' }, itinerary } };
      }
      if (body.action === 'broadcastNotification') {
        this.broadcastRequests.push({ email: me, timestamp: body.timestamp, ...p });
        const push = { attempted: true, ok: !this.failBroadcastPush, error: this.failBroadcastPush ? 'Simulated OneSignal failure.' : undefined };
        notifications.unshift({
          id: `n${notifications.length + 1}`, at: new Date().toISOString(), title: p.title, message: p.body,
          eventId: '', groups: parseGroups(p.groups), sentBy: me, pushStatus: push.ok ? 'Sent' : `Failed: ${push.error}`,
        });
        return { ok: true, data: { push, notifications: [...notifications] } };
      }
      if (body.action === 'deleteEvent') {
        const i = itinerary.findIndex((e) => e.id === p.eventId && e.title === p.title);
        if (i < 0) return { ok: false, code: 'CONFLICT', error: 'The schedule changed.' };
        itinerary.splice(i, 1);
        itinerary.forEach((e, n) => { e.id = String(n + 1); });
        return { ok: true, data: { itinerary } };
      }
      if (body.action === 'addPickup') {
        logistics.push({ id: `G${logistics.length + 1}`, name: p.name, members: p.members, contact: p.contact, email: p.email, arrival: '', departure: '', mode: p.mode, pickupStatus: p.pickupStatus, dropStatus: 'Pending', giftCount: 0 });
        return { ok: true, data: { logistics } };
      }
      if (body.action === 'updateDropoff') {
        logistics.find((g) => g.id === p.id).dropStatus = p.status;
        return { ok: true, data: { logistics } };
      }
      if (body.action === 'incrementGiftCount') {
        const row = logistics.find((g) => g.id === p.id);
        row.giftCount = (Number(row.giftCount) || 0) + 1;
        return { ok: true, data: { logistics } };
      }
      if (body.action === 'decrementGiftCount') {
        const row = logistics.find((g) => g.id === p.id);
        row.giftCount = Math.max(0, (Number(row.giftCount) || 0) - 1);
        return { ok: true, data: { logistics } };
      }
      if (body.action === 'updateLogistics') { // partial update: only keys the client sent
        const row = logistics.find((g) => g.id === p.id);
        const changed = Object.keys(p).filter((k) => k !== 'id' && row[k] !== p[k]);
        changed.forEach((k) => { row[k] = p[k]; });
        return { ok: true, data: { id: p.id, changed, logistics } };
      }
      return { ok: true, data: { members } };
    },
  };
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ✓ ${msg}`);
};

async function newPage(browser, backend, query = '', eventName = 'Test Fest', options = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack || e.message));
  page.on('dialog', (d) => d.accept());
  if (options.clock) await page.clock.install();
  await page.addInitScript(({ serviceWorkerStub }) => {
    window.__cspViolations = [];
    window.__oneSignalPermissionRequests = 0;
    window.addEventListener('beforeunload', () => sessionStorage.setItem('__testBeforeUnload', 'true'));
    if (serviceWorkerStub) {
      const workerEvents = new EventTarget();
      const registration = {
        registerCalls: 0,
        updateCalls: 0,
        update: async () => { registration.updateCalls += 1; },
      };
      const hasExistingRegistration = serviceWorkerStub === 'controlled';
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: Object.assign(workerEvents, {
          controller: hasExistingRegistration ? {} : null,
          getRegistration: async () => hasExistingRegistration ? registration : undefined,
          register: async () => {
            registration.registerCalls += 1;
            return registration;
          },
        }),
      });
      window.__swRegistration = registration;
      window.__activateAppUpdate = () => workerEvents.dispatchEvent(new Event('controllerchange'));
    }
    if (new URLSearchParams(location.search).has('pushOn') && 'Notification' in window) {
      Object.defineProperty(Notification, 'permission', { configurable: true, value: 'granted' });
    }
    document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, { serviceWorkerStub: options.serviceWorkerStub || '' });
  const pageConfig = CONFIG.replace("EVENT_NAME: 'Test Fest'", `EVENT_NAME: ${JSON.stringify(eventName)}`);
  await page.route('**/config.js', (r) => r.fulfill({ body: pageConfig, contentType: 'text/javascript' }));
  await page.route('https://accounts.google.com/**', (r) => r.fulfill({ body: GSI_STUB, contentType: 'text/javascript' }));
  await page.route('https://cdn.onesignal.com/**', (r) => r.fulfill({ body: ONESIGNAL_STUB, contentType: 'text/javascript' }));
  await page.route('https://script.google.com/**', async (r) => {
    const body = JSON.parse(r.request().postData());
    if (backend.delayMs) await new Promise((res) => setTimeout(res, backend.delayMs));
    await r.fulfill({ body: JSON.stringify(backend.handle(body)), contentType: 'application/json' });
  });
  await page.goto(`http://localhost:${PORT}/index.html${query}`);
  return page;
}

async function signIn(page, email, token = jwt(email, email)) {
  await page.evaluate((t) => { window.__nextToken = t; }, token);
  await page.click('#fake-gsi');
}

/** Dismiss the Ganesh Vandana welcome splash (shown on every sign-in and app open). */
async function enter(page) {
  await page.waitForSelector('#welcome-splash [data-welcome="enter"]');
  await page.click('[data-welcome="enter"]');
  await page.waitForSelector('#welcome-splash', { state: 'detached' });
}

const visible = (page, sel) => page.$eval(sel, (el) => !el.classList.contains('hidden'));
async function assertTourStep(page, id, tab, target = null) {
  const root = page.locator('#tour-root');
  assert((await root.getAttribute('data-step-id')) === id, `tour step is ${id}`);
  assert((await page.locator('#bottom-nav [aria-current="page"]').getAttribute('data-tab')) === tab, `${id} selects ${tab}`);
  const targetSelector = target || await root.getAttribute('data-step-target');
  if (targetSelector) assert(await page.locator(targetSelector).isVisible(), `${id} target is visible`);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const backend = makeBackend();

    console.log('Admin tour visits every host tab without running controls');
    const adminTourBackend = makeBackend();
    adminTourBackend.members.find((m) => m.email === 'admin@gmail.com').tourStatus = 'Pending';
    adminTourBackend.itinerary.splice(0);
    adminTourBackend.logistics.splice(0);
    adminTourBackend.notifications.splice(0);
    const adminTourPage = await newPage(browser, adminTourBackend);
    await adminTourPage.waitForSelector('#fake-gsi');
    await signIn(adminTourPage, 'admin@gmail.com');
    await enter(adminTourPage);
    await adminTourPage.waitForSelector('#tour-root');
    const adminTourSteps = [
      ['welcome', 'schedule'],
      ['schedule', 'schedule', '#view [data-tour="schedule-overview"]'],
      ['schedule-days', 'schedule'],
      ['notifications', 'notifications', '#view [data-tour="notifications-overview"]'],
      ['announce', 'notifications', '#view [data-tour="announce-fab"]'],
      ['event-control', 'control', '#view [data-tour="event-control"]'],
      ['pick-drop', 'pickups', '#view [data-tour="pick-drop-overview"]'],
      ['members', 'members', '#view [data-tour="members-overview"]'],
      ['rooms', 'rooms', '#view [data-tour="rooms-overview"]'],
      ['notify', 'schedule'],
      ['profile', 'schedule', '#account-btn'],
      ['summary', 'schedule'],
    ];
    for (const [i, [id, tab, target]] of adminTourSteps.entries()) {
      await assertTourStep(adminTourPage, id, tab, target);
      if (id === 'notifications') assert(await adminTourPage.isVisible('text=No announcements yet'), 'empty notifications screen remains explained');
      if (id === 'event-control') assert(await adminTourPage.isVisible('text=No ceremonies yet'), 'empty Event Control screen remains explained');
      if (id === 'announce') assert(await adminTourPage.isVisible('text=Tap 📣 Announce to send your first note'), 'Announce tour step explains the empty notices screen');
      if (id === 'rooms') assert(await adminTourPage.isVisible('text=No places of stay yet'), 'empty Rooms screen remains explained');
      if (id === 'pick-drop') assert(await adminTourPage.isVisible('text=No travel plans yet'), 'empty Pick & Drop screen remains explained');
      if (id === 'members') assert(await adminTourPage.isVisible('text=No group labels yet'), 'empty group catalog remains explained');
      if (i < adminTourSteps.length - 1) await adminTourPage.click('[data-tour="next"]');
    }
    assert(adminTourBackend.audit.length === 0 && adminTourBackend.itinerary.length === 0 && adminTourBackend.logistics.length === 0,
      'admin tour does not execute highlighted controls');
    assert(await adminTourPage.evaluate(() => window.__oneSignalPermissionRequests) === 0, 'tour never requests notification permission');
    await adminTourPage.click('[data-tour="next"]');
    await adminTourPage.waitForSelector('#tour-root', { state: 'detached' });
    assert(adminTourBackend.tourCalls.join() === 'admin@gmail.com|Completed', 'admin tour completion is recorded');
    await adminTourPage.click('#account-btn');
    await adminTourPage.click('[data-modal="tour"]');
    await adminTourPage.waitForSelector('#tour-root');
    for (let i = 0; i < 5; i++) await adminTourPage.click('[data-tour="next"]');
    await assertTourStep(adminTourPage, 'event-control', 'control', '#view [data-tour="event-control"]');
    await adminTourPage.click('[data-tour="skip"]');
    await adminTourPage.waitForSelector('#tour-root', { state: 'detached' });
    assert(adminTourBackend.tourCalls.length === 1, 'replay uses the current Admin path without another completion write');
    await adminTourPage.close();

    console.log('Admin standalone Broadcast targeting and WhatsApp handoff');
    const broadcastBackend = makeBackend();
    broadcastBackend.notifications.splice(0);
    broadcastBackend.groupCatalog.push(
      { label: 'Group A', status: 'Active' },
      { label: 'Group B', status: 'Active' },
      { label: 'Outside', status: 'Active' },
    );
    broadcastBackend.members.find((m) => m.email === 'viewer@gmail.com').groups = ['Group A'];
    broadcastBackend.members.push(
      { email: 'beta@gmail.com', role: 'Atithi', addedBy: 'admin@gmail.com', addedDate: '', tourStatus: 'Completed', groups: ['Group B'] },
      { email: 'outside@gmail.com', role: 'Atithi', addedBy: 'admin@gmail.com', addedDate: '', tourStatus: 'Completed', groups: ['Outside'] },
    );
    const broadcastPage = await newPage(browser, broadcastBackend);
    await broadcastPage.waitForSelector('#fake-gsi');
    await signIn(broadcastPage, 'admin@gmail.com');
    await enter(broadcastPage);
    const openComposer = async () => {
      await broadcastPage.click('[data-action="open-composer"]');
      await broadcastPage.waitForSelector('#modal-root #broadcast-title');
    };
    await broadcastPage.click('[data-tab="notifications"]');
    await broadcastPage.waitForSelector('[data-action="open-composer"]');
    await openComposer();
    await broadcastPage.fill('#broadcast-title', 'Draft survives');
    await broadcastPage.click('#modal-root [data-modal="cancel"]');
    await broadcastPage.waitForSelector('[data-action="open-composer"] >> text=Draft');
    await openComposer();
    assert(await broadcastPage.inputValue('#broadcast-title') === 'Draft survives', 'closing the composer keeps the draft');
    broadcastBackend.delayMs = 500;
    await broadcastPage.fill('#broadcast-title', 'Audience update');
    await broadcastPage.fill('#broadcast-body', 'Please use the east entrance.');
    await broadcastPage.check('input[data-action="broadcast-groups"][value="Group A"]');
    await broadcastPage.check('input[data-action="broadcast-groups"][value="Group B"]');
    await broadcastPage.click('[data-action="broadcast-send"]');
    await broadcastPage.waitForSelector('[data-action="broadcast-send"] .spinner');
    assert(await broadcastPage.isDisabled('[data-action="broadcast-send"]'), 'Broadcast button disables while the request is pending');
    await broadcastPage.waitForSelector('#toast-root >> text=Broadcast sent');
    await broadcastPage.waitForSelector('#modal-root #broadcast-title', { state: 'detached' });
    broadcastBackend.delayMs = 0;
    broadcastBackend.notifications[0].pushStatus = 'Failed: Simulated OneSignal failure.';
    await broadcastPage.click('[data-tab="control"]');
    await broadcastPage.click('[data-tab="notifications"]');
    await broadcastPage.waitForSelector('#view article');
    assert(!/failed/i.test(await broadcastPage.textContent('#view')), 'admins never see push failures on Notices');
    assert(broadcastBackend.broadcastRequests[0].email === 'admin@gmail.com' &&
      broadcastBackend.broadcastRequests[0].title === 'Audience update' &&
      broadcastBackend.broadcastRequests[0].body === 'Please use the east entrance.' &&
      broadcastBackend.broadcastRequests[0].groups.join(',') === 'Group A,Group B',
    'broadcast sends the exact composed message and selected groups');

    for (const [email, expected] of [
      ['viewer@gmail.com', true],
      ['beta@gmail.com', true],
      ['outside@gmail.com', false],
    ]) {
      const memberPage = await newPage(browser, broadcastBackend);
      await memberPage.waitForSelector('#fake-gsi');
      await signIn(memberPage, email);
      await enter(memberPage);
      await memberPage.click('[data-tab="notifications"]');
      if (expected) {
        await memberPage.waitForSelector('#view >> text=Audience update');
        assert((await memberPage.textContent('#view')).includes('Please use the east entrance.'),
          `${email} receives the announcement for a matching group`);
      } else {
        await memberPage.waitForSelector('#view >> text=No announcements yet');
        assert(!(await memberPage.textContent('#view')).includes('Audience update'),
          'members outside selected groups do not see the announcement');
      }
      await memberPage.close();
    }

    await openComposer();
    assert(await broadcastPage.inputValue('#broadcast-title') === '', 'a sent announcement clears the draft');
    await broadcastPage.fill('#broadcast-title', 'All-member update');
    await broadcastPage.fill('#broadcast-body', 'Everyone is welcome.');
    broadcastBackend.delayMs = 250;
    await broadcastPage.click('[data-action="broadcast-send"]');
    await broadcastPage.waitForSelector('[data-action="broadcast-send"][disabled]');
    await broadcastPage.waitForSelector('#modal-root #broadcast-title', { state: 'detached' });
    broadcastBackend.delayMs = 0;
    assert(broadcastBackend.broadcastRequests[1].groups.length === 0, 'no group selection sends to everyone');

    broadcastBackend.failBroadcastPush = true;
    await openComposer();
    await broadcastPage.fill('#broadcast-title', 'Bring umbrellas');
    await broadcastPage.fill('#broadcast-body', 'Meet at the covered entrance.');
    broadcastBackend.delayMs = 500;
    const whatsappPopupPromise = broadcastPage.waitForEvent('popup');
    await broadcastPage.click('[data-action="broadcast-whatsapp"]');
    const whatsappPopup = await whatsappPopupPromise;
    assert(whatsappPopup.url() === 'about:blank',
      'WhatsApp tab opens synchronously before the broadcast request completes');
    await broadcastPage.waitForSelector('#toast-root >> text=push delivery failed');
    const pushFailureToast = await broadcastPage.locator('#toast-root').textContent();
    assert(pushFailureToast.includes('delivery failed') && !pushFailureToast.includes('Simulated OneSignal failure'),
      'push failure toast gives a short status without exposing provider diagnostics');
    await whatsappPopup.waitForURL(/api\.whatsapp\.com\/send/, { waitUntil: 'commit' });
    const whatsappText = new URL(whatsappPopup.url()).searchParams.get('text');
    assert(whatsappText === '*Bring umbrellas*\n\nMeet at the covered entrance.' &&
      !whatsappText.includes('Group A') && !whatsappText.includes('Group B'),
    'WhatsApp receives the composed title and body without audience labels even when push delivery fails');

    const broadcastsBeforeRejectedRequest = broadcastBackend.broadcastRequests.length;
    broadcastBackend.failNextAction = 'broadcastNotification';
    broadcastBackend.delayMs = 250;
    await openComposer();
    await broadcastPage.fill('#broadcast-title', 'Rejected message');
    await broadcastPage.fill('#broadcast-body', 'This must not be sent.');
    const rejectedPopupPromise = broadcastPage.waitForEvent('popup');
    await broadcastPage.click('[data-action="broadcast-whatsapp"]');
    const rejectedPopup = await rejectedPopupPromise;
    const rejectedClosePromise = rejectedPopup.waitForEvent('close');
    await broadcastPage.waitForSelector('#toast-root >> text=Simulated request failure.');
    await rejectedClosePromise;
    broadcastBackend.delayMs = 0;
    assert(rejectedPopup.isClosed(), 'rejected broadcast closes its temporary WhatsApp tab');
    assert(broadcastBackend.broadcastRequests.length === broadcastsBeforeRejectedRequest,
      'rejected request is not recorded as an accepted broadcast');
    await broadcastPage.close();

    const atithiBroadcastPage = await newPage(browser, broadcastBackend);
    await atithiBroadcastPage.waitForSelector('#fake-gsi');
    await signIn(atithiBroadcastPage, 'viewer@gmail.com');
    await enter(atithiBroadcastPage);
    await atithiBroadcastPage.click('[data-tab="notifications"]');
    await atithiBroadcastPage.waitForSelector('#view >> text=Audience update');
    assert(await atithiBroadcastPage.locator('[data-action="open-composer"]').count() === 0, 'Atithi cannot see the Announce button');
    assert(!(await visible(atithiBroadcastPage, '[data-tab="rooms"]')), 'Atithi without a room does not see the Rooms tab');
    await atithiBroadcastPage.close();

    console.log('Admin manages places of stay and rooms; guests see only their own room');
    const roomBackend = makeBackend();
    roomBackend.members.push({ email: 'beta@gmail.com', role: 'Atithi', addedBy: 'admin@gmail.com', addedDate: '', tourStatus: 'Completed', groups: [] });
    const roomPage = await newPage(browser, roomBackend);
    await roomPage.waitForSelector('#fake-gsi');
    await signIn(roomPage, 'admin@gmail.com');
    await enter(roomPage);
    await roomPage.click('[data-tab="rooms"]');
    await roomPage.waitForSelector('#view >> text=No places of stay yet');
    assert(await roomPage.isDisabled('[data-unassigned] [data-action="open-assign-room"][data-email="viewer@gmail.com"]'), 'room assignment waits for a place of stay');
    assert(await roomPage.isHidden('#view button[data-action="open-assign-room"]:not([data-email])'), 'there is no global assign button, only one per member');
    assert(await roomPage.isHidden('[data-my-room-card]'), 'admin without a room has no My Room card');
    await roomPage.fill('form[data-action="add-stay"] input[name="label"]', 'Hotel Leela');
    await roomPage.click('form[data-action="add-stay"] button[type="submit"]');
    await roomPage.waitForSelector('#view >> text=Hotel Leela');
    await roomPage.click('[data-unassigned] [data-action="open-assign-room"][data-email="viewer@gmail.com"]');
    await roomPage.waitForSelector('#modal-root select[name="stay"]');
    await roomPage.fill('#modal-root input[name="room"]', '204');
    await roomPage.fill('#modal-root [data-member-filter]', 'viewer');
    assert(await roomPage.isHidden('#modal-root [data-member-option="beta@gmail.com"]'), 'member filter narrows the picker');
    await roomPage.check('#modal-root input[name="emails"][value="viewer@gmail.com"]');
    await roomPage.fill('#modal-root [data-member-filter]', '');
    await roomPage.check('#modal-root input[name="emails"][value="beta@gmail.com"]');
    await roomPage.click('#modal-root [data-modal="confirm"]');
    await roomPage.waitForSelector('#view [data-action="open-room"][data-room="204"]');
    const roomReq = roomBackend.roomRequests[0];
    assert(roomReq.stay === 'Hotel Leela' && roomReq.room === '204' && [...roomReq.emails].sort().join() === 'beta@gmail.com,viewer@gmail.com',
      'several members are assigned to one room in a single request');
    assert((await roomPage.textContent('#view [data-action="open-room"][data-room="204"]')).includes('2 guests'), 'room tile shows its occupancy');
    await roomPage.click('#view [data-action="open-room"][data-room="204"]');
    await roomPage.waitForSelector('#modal-root >> text=Room 204');
    await roomPage.click('#modal-root [data-room="clear"][data-email="beta@gmail.com"]');
    await roomPage.waitForSelector('#modal-root [data-room="clear"][data-email="beta@gmail.com"]', { state: 'detached' });
    assert((await roomPage.textContent('#modal-root')).includes('1 guest staying here'), 'room details refresh after removing a guest');
    await roomPage.click('#modal-root [data-modal="cancel"]');
    assert(await roomPage.isVisible('[data-unassigned] [data-action="open-assign-room"][data-email]'), 'members without a room are listed without expanding anything');
    assert(await roomPage.isVisible('[data-stay-section="Hotel Leela"].border-2'), 'each place of stay sits in its own highlighted box');
    assert(await roomPage.isVisible('[data-stay-manager] form[data-action="add-stay"]'), 'places of stay manager is open while none exist and after the first is added');
    await roomPage.click('[data-stay-manager] summary');
    assert(await roomPage.isHidden('[data-stay-manager] form[data-action="add-stay"]'), 'places of stay manager collapses from its header');
    await roomPage.fill('[data-action="room-search"]', 'Hotel');
    assert(await roomPage.isHidden('[data-stay-manager] form[data-action="add-stay"]'), 'collapsed manager stays collapsed across refreshes');
    assert(await roomPage.isVisible('[data-stay-section="Hotel Leela"] [data-action="open-room"]'), 'rooms stay visible while the manager is collapsed');
    await roomPage.click('[data-stay-manager] summary');
    assert(await roomPage.isVisible('[data-stay-manager] form[data-action="add-stay"]'), 'places of stay manager expands again');
    await roomPage.fill('[data-action="room-search"]', 'no-such-room');
    await roomPage.waitForSelector('#view >> text=No matching rooms');
    assert(roomBackend.audit.length === 3, 'every room mutation reaches the audited admin backend');
    await roomPage.close();

    const roomAdmin = roomBackend.members.find((m) => m.email === 'admin@gmail.com');
    roomAdmin.stay = 'Hotel Leela';
    roomAdmin.room = '301';
    const roomAdminPage = await newPage(browser, roomBackend);
    await roomAdminPage.waitForSelector('#fake-gsi');
    await signIn(roomAdminPage, 'admin@gmail.com');
    await enter(roomAdminPage);
    await roomAdminPage.click('[data-tab="rooms"]');
    assert(await roomAdminPage.textContent('[data-my-room-card] [data-my-room]') === '301', 'an admin with a room sees their own My Room card on the Rooms tab');
    assert(await roomAdminPage.evaluate(() => {
      const card = document.querySelector('[data-my-room-card]');
      const unassigned = document.querySelector('[data-unassigned]');
      return !unassigned || !!(unassigned.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), 'the admin My Room card sits after the Without a room section');
    const roomCardText = await roomAdminPage.textContent('[data-my-room-card]');
    assert(roomCardText.includes('My Place of Stay') && !roomCardText.includes('Need help'), 'admin room card is labelled My Place of Stay without the help line');
    assert((await roomAdminPage.textContent('[data-tab="rooms"]')).trim() === 'Rooms', 'admins keep the Rooms tab label');
    await roomAdminPage.close();

    const roomGuestPage = await newPage(browser, roomBackend);
    await roomGuestPage.waitForSelector('#fake-gsi');
    await signIn(roomGuestPage, 'viewer@gmail.com');
    await enter(roomGuestPage);
    await roomGuestPage.waitForSelector('[data-tab="rooms"]:not(.hidden)');
    await roomGuestPage.click('[data-tab="rooms"]');
    assert((await roomGuestPage.textContent('[data-tab="rooms"]')).trim() === 'My Room', 'Atithis see the tab as My Room');
    assert((await roomGuestPage.textContent('#view h2, #view h1')).includes('My Room'), 'Atithi room page is titled My Room');
    const guestCardText = await roomGuestPage.textContent('[data-my-room-card]');
    assert(guestCardText.includes('Need help with your room') && !guestCardText.includes('My Place of Stay'), 'Atithis see Place of Stay and the help line');
    assert(await roomGuestPage.textContent('#view [data-my-room]') === '204', 'guest sees their own room number');
    assert((await roomGuestPage.textContent('#view')).includes('Hotel Leela') && !(await roomGuestPage.textContent('#view')).includes('beta@gmail.com'),
      'guest sees their place of stay but not other occupants');
    await roomGuestPage.close();

    console.log('Tour uses stable fallbacks when Atithi screens are empty');
    const sparseTourBackend = makeBackend();
    sparseTourBackend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus = 'Pending';
    sparseTourBackend.itinerary.splice(0);
    sparseTourBackend.logistics.splice(0);
    sparseTourBackend.notifications.splice(0);
    const sparseTourPage = await newPage(browser, sparseTourBackend, '?pushOn=1');
    await sparseTourPage.waitForSelector('#fake-gsi');
    await signIn(sparseTourPage, 'viewer@gmail.com');
    await enter(sparseTourPage);
    await sparseTourPage.waitForSelector('#tour-root');
    assert(!(await visible(sparseTourPage, '[data-tab="control"]')), 'Event Control is not available to Atithis');
    await sparseTourPage.click('[data-tour="next"]');
    await assertTourStep(sparseTourPage, 'schedule', 'schedule', '#view [data-tour="schedule-overview"]');
    await sparseTourPage.click('[data-tour="next"]');
    await assertTourStep(sparseTourPage, 'schedule-days', 'schedule', '#view [data-tour="schedule-overview"]');
    await sparseTourPage.click('[data-tour="next"]');
    await assertTourStep(sparseTourPage, 'notifications', 'notifications', '#view [data-tour="notifications-overview"]');
    await sparseTourPage.click('[data-tour="next"]');
    await assertTourStep(sparseTourPage, 'travel', 'travel', '#view [data-tour="travel-overview"]');
    assert(await sparseTourPage.isVisible('text=No travel plans yet'), 'no-plan travel guidance remains visible');
    assert((await sparseTourPage.textContent('#tour-body')).includes('confirm your RSVP'),
      'no-plan tour copy prompts Atithis to confirm their RSVP with the family');
    await sparseTourPage.click('[data-tour="next"]');
    await assertTourStep(sparseTourPage, 'notify', 'schedule');
    assert(await sparseTourPage.locator('#tour-root').getAttribute('data-step-target') === '',
      'hidden notification banner does not become the spotlight target');
    await sparseTourPage.waitForFunction(() => document.querySelector('#tour-root [data-tour="spot"]')?.classList.contains('hidden'));
    assert(await sparseTourPage.$eval('#tour-root [data-tour="spot"]', (el) => el.classList.contains('hidden')),
      'subscribed users get centered notification guidance without a spotlight');
    assert(await sparseTourPage.evaluate(() => window.__oneSignalPermissionRequests) === 0,
      'notification guidance never requests permission');
    await sparseTourPage.click('[data-tour="skip"]');
    await sparseTourPage.waitForSelector('#tour-root', { state: 'detached' });
    await sparseTourPage.close();

    console.log('Gate (signed out)');
    let page = await newPage(browser, backend);
    await page.waitForSelector('#fake-gsi');
    assert(await page.isVisible('text=private to invited guests'), 'login gate shown');
    assert(!(await visible(page, '#bottom-nav')), 'nav hidden while signed out');
    assert(!(await visible(page, '#account-btn')), 'account button hidden while signed out');
    assert(await page.$('meta[http-equiv="Content-Security-Policy"]') !== null, 'CSP meta present');

    console.log('Install prompt confirms only after the browser reports installation');
    const installPage = await newPage(browser, makeBackend());
    await installPage.waitForSelector('#fake-gsi');
    await installPage.evaluate(() => {
      const prompt = new Event('beforeinstallprompt', { cancelable: true });
      prompt.prompt = () => {};
      Object.defineProperty(prompt, 'userChoice', { value: Promise.resolve({ outcome: 'accepted' }) });
      window.dispatchEvent(prompt);
    });
    await installPage.click('#install-btn');
    await installPage.waitForTimeout(0);
    assert(await visible(installPage, '#banner-install'), 'accepted native prompt keeps install card visible while installation is pending');
    assert((await installPage.textContent('#install-text')).includes('Waiting'),
      'pending install copy does not claim installation succeeded');
    await installPage.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    assert(await visible(installPage, '#banner-install'), 'confirmed install card stays visible until dismissed');
    assert((await installPage.textContent('#install-text')).includes('Test Fest') &&
      (await installPage.textContent('#install-text')).includes('Installed'),
    'confirmed install names the configured app');
    assert(await visible(installPage, '#install-dismiss'), 'user can dismiss the install confirmation');
    await installPage.waitForFunction(() => document.querySelector('#banner-install')?.classList.contains('hidden'));
    assert(!(await visible(installPage, '#banner-install')), 'install confirmation disappears after five seconds');
    await installPage.close();

    console.log('Installed apps check for and safely apply updates');
    const updatePage = await newPage(browser, makeBackend(), '', 'Test Fest', {
      clock: true,
      serviceWorkerStub: 'controlled',
    });
    await updatePage.waitForSelector('#fake-gsi');
    await updatePage.waitForFunction(() => window.__swRegistration.updateCalls >= 1);
    assert(true, 'service worker checks for an update after registration');
    assert(await updatePage.evaluate(() => window.__swRegistration.registerCalls) === 0,
      'app reuses the existing combined service-worker registration');
    const checksBeforeForeground = await updatePage.evaluate(() => window.__swRegistration.updateCalls);
    await updatePage.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert(await updatePage.evaluate(() => window.__swRegistration.updateCalls) > checksBeforeForeground,
      'returning to the foreground checks for an update');
    const checksBeforeInterval = await updatePage.evaluate(() => window.__swRegistration.updateCalls);
    await updatePage.clock.fastForward(30 * 60 * 1000);
    assert(await updatePage.evaluate(() => window.__swRegistration.updateCalls) > checksBeforeInterval,
      'an open app checks for updates every 30 minutes');
    await updatePage.evaluate(() => window.__activateAppUpdate());
    assert(await visible(updatePage, '#banner-update'), 'an activated replacement worker shows the update card');
    assert((await updatePage.textContent('#update-text')).includes('App updated'),
      'update card explains that a reload is ready');
    const manualReload = updatePage.waitForNavigation();
    await updatePage.click('#update-btn');
    await manualReload;
    assert(await updatePage.evaluate(() => sessionStorage.getItem('__testBeforeUnload')) === 'true',
      'Reload applies the update immediately');
    await updatePage.close();

    const firstInstallPage = await newPage(browser, makeBackend(), '', 'Test Fest', {
      serviceWorkerStub: 'uncontrolled',
    });
    await firstInstallPage.waitForSelector('#fake-gsi');
    await firstInstallPage.evaluate(() => window.__activateAppUpdate());
    await firstInstallPage.evaluate(() => window.__activateAppUpdate());
    assert(!(await visible(firstInstallPage, '#banner-update')),
      'controller changes during first install do not show a false update prompt');
    await firstInstallPage.close();

    const safeReloadPage = await newPage(browser, makeBackend(), '', 'Test Fest', {
      clock: true,
      serviceWorkerStub: 'controlled',
    });
    await safeReloadPage.waitForSelector('#fake-gsi');
    await safeReloadPage.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'update-reload-guard';
      document.body.append(input);
      input.focus();
      window.__activateAppUpdate();
    });
    await safeReloadPage.clock.fastForward(30 * 1000);
    assert(await safeReloadPage.evaluate(() => !sessionStorage.getItem('__testBeforeUnload')),
      'automatic update reload waits while an editable control has focus');
    const safeReload = safeReloadPage.waitForNavigation();
    await safeReloadPage.evaluate(() => document.querySelector('#update-reload-guard').blur());
    await safeReloadPage.clock.fastForward(1000);
    await safeReload;
    assert(await safeReloadPage.evaluate(() => sessionStorage.getItem('__testBeforeUnload')) === 'true',
      'automatic update reload proceeds after the app becomes idle');
    await safeReloadPage.close();

    const requestGuardBackend = makeBackend();
    const requestGuardPage = await newPage(browser, requestGuardBackend, '', 'Test Fest', {
      clock: true,
      serviceWorkerStub: 'controlled',
    });
    await requestGuardPage.waitForSelector('#fake-gsi');
    await signIn(requestGuardPage, 'admin@gmail.com');
    await enter(requestGuardPage);
    await requestGuardPage.evaluate(() => window.__activateAppUpdate());
    await requestGuardPage.clock.fastForward(29 * 1000);
    requestGuardBackend.delayMs = 700;
    await requestGuardPage.click('#refresh-btn');
    await requestGuardPage.clock.fastForward(1000);
    assert(await requestGuardPage.evaluate(() => !sessionStorage.getItem('__testBeforeUnload')),
      'automatic update reload waits while a background request is active');
    await requestGuardPage.waitForTimeout(750);
    const requestGuardReload = requestGuardPage.waitForNavigation();
    await requestGuardPage.clock.fastForward(1000);
    await requestGuardReload;
    assert(await requestGuardPage.evaluate(() => sessionStorage.getItem('__testBeforeUnload')) === 'true',
      'automatic update reload proceeds after the background request finishes');
    await requestGuardPage.close();

    console.log('Token issued for another client is rejected client-side');
    const before = backend.calls;
    const foreign = `h.${b64({ email: 'admin@gmail.com', aud: 'evil.apps.googleusercontent.com', exp: Math.floor(Date.now() / 1000) + 3600 })}.s`;
    await signIn(page, 'admin@gmail.com', foreign);
    await page.waitForSelector('text=Sign-in failed');
    assert(backend.calls === before, 'foreign-audience token never sent to backend');

    console.log('Non-member is denied');
    await signIn(page, 'stranger@gmail.com');
    await page.waitForSelector('text=Access not granted');
    assert(await page.isVisible('text=stranger@gmail.com'), 'denied screen names the email');
    assert(await page.$('#fake-gsi') !== null, 'can try another account');
    assert(await page.evaluate(() => !localStorage.getItem('evt.credential')), 'credential cleared on deny');

    console.log('Viewer');
    backend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus = 'Pending';
    await signIn(page, 'viewer@gmail.com');
    await page.waitForSelector('#welcome-splash');
    assert(await page.isVisible('text=श्री गणेशाय नमः'), 'welcome splash opens with Ganesh Vandana');
    assert(await page.isVisible('#welcome-title'), 'splash greets the guest by name');
    await enter(page);
    await page.waitForFunction(() => window.__oneSignalLog.some((x) => x === `login:m_${'a'.repeat(40)}`));
    assert(true, 'signed-in member is associated with their opaque OneSignal group ID');
    await page.waitForSelector('text=Namaste');
    const bar = await page.$eval('[data-progress]', (e) => ({ want: `${e.dataset.progress}%`, got: e.style.width }));
    assert(bar.got === bar.want, 'progress bar width applied without inline style attributes');
    const scheduleMapLink = await page.$eval('#view a[href="https://maps.app.goo.gl/welcome123"]',
      (link) => ({ target: link.getAttribute('target'), rel: link.getAttribute('rel') }));
    assert(scheduleMapLink.target === null && scheduleMapLink.rel === null,
      'schedule map links navigate in the current context for reliable iOS Maps handoff');

    console.log('Marquee recalculates when sign-in controls narrow the header');
    const marqueePage = await newPage(browser, backend, '', 'A Long Celebration Name That Must Fully Scroll Across the Header');
    await marqueePage.setViewportSize({ width: 390, height: 844 });
    await marqueePage.waitForSelector('#fake-gsi');
    await marqueePage.evaluate(() => document.fonts.ready);
    await marqueePage.waitForTimeout(200);
    const initialTitleWidth = await marqueePage.$eval('#app-title', (box) => box.clientWidth);
    await signIn(marqueePage, 'admin@gmail.com');
    await enter(marqueePage);
    await marqueePage.waitForTimeout(200);
    const marqueeMeasurement = await marqueePage.evaluate(() => {
      const box = document.querySelector('#app-title');
      const text = document.querySelector('#app-title-text');
      return {
        boxWidth: box.clientWidth,
        shift: Math.abs(parseFloat(getComputedStyle(text).getPropertyValue('--marquee-shift')) || 0),
        required: Math.ceil(text.scrollWidth - box.clientWidth),
      };
    });
    assert(marqueeMeasurement.boxWidth < initialTitleWidth, 'sign-in controls reduce available title width without a window resize');
    assert(marqueeMeasurement.shift >= marqueeMeasurement.required, 'marquee endpoint covers the complete current text overflow');
    await marqueePage.close();

    console.log('Role-specific Atithi tour');
    await page.waitForSelector('#tour-root [data-tour="card"]');
    await assertTourStep(page, 'welcome', 'schedule');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'schedule', 'schedule', '#view [data-tour="schedule-overview"]');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'schedule-days', 'schedule');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'notifications', 'notifications', '#view [data-tour="notifications-overview"]');
    await page.click('[data-tour="back"]');
    await assertTourStep(page, 'schedule-days', 'schedule');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'notifications', 'notifications');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'travel', 'travel', '#view [data-tour="travel-overview"]');
    assert((await page.textContent('#tour-body')).includes('latest plan'),
      'travel tour reminds Atithis to correct details that no longer match their plan');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'notify', 'schedule');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'profile', 'schedule', '#account-btn');
    await page.click('[data-tour="next"]');
    await assertTourStep(page, 'summary', 'schedule');
    await page.click('[data-tour="skip"]');
    await page.waitForSelector('#tour-root', { state: 'detached' });
    await page.waitForTimeout(200);
    assert(backend.tourCalls.join() === 'viewer@gmail.com|Skipped', 'skip recorded once via completeTour');
    assert(backend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus === 'Skipped', 'tour status saved for the guest');
    await page.click('#refresh-btn');
    await page.waitForTimeout(300);
    assert(!(await page.$('#tour-root')), 'tour does not replay after a sync');
    await page.click('#account-btn');
    backend.delayMs = 300;
    await page.selectOption('#profile-language', 'hi');
    await page.waitForSelector('#profile-language + span .spinner');
    await page.waitForSelector('#toast-root >> text=भाषा हिन्दी पर बदल गई।');
    backend.delayMs = 0;
    await page.waitForFunction(() => document.documentElement.lang === 'hi');
    assert(await page.textContent('[data-nav-key="nav.schedule"]') === 'कार्यक्रम', 'profile language switch translates app navigation');
    assert(backend.members.find((m) => m.email === 'viewer@gmail.com').language === 'hi', 'profile language preference persists in the mock member');
    await page.click('[data-modal="cancel"]');
    await page.click('[data-tab="travel"]');
    assert(await page.textContent('#view h2') === 'मेरी यात्रा', 'Hindi mode translates the My Travel page heading');
    await page.click('[data-tab="schedule"]');
    assert((await page.textContent('#view')).includes('स्वागत'), 'Hindi mode shows the Hindi itinerary title');
    assert((await page.textContent('#view')).includes('हॉल'), 'Hindi mode shows the Hindi itinerary location');
    await page.click('#account-btn');
    await page.click('[data-modal="tour"]');
    await page.waitForSelector('#tour-root');
    assert((await page.textContent('#tour-title')).includes('नमस्ते'), 'Hindi profile replay opens a Hindi tour');
    assert((await page.textContent('[data-tour="skip"]')) === 'टूर छोड़ें', 'Hindi tour controls are translated');
    assert((await page.textContent('[data-tour="next"]')) === 'आगे', 'Hindi tour next button is translated');
    await page.click('[data-tour="skip"]');
    await page.waitForSelector('#tour-root', { state: 'detached' });
    await page.click('#account-btn');
    await page.selectOption('#profile-language', 'en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.click('[data-modal="cancel"]');

    await page.click('[data-tab="notifications"]');
    await page.waitForSelector('#view >> text=Welcome is live');
    backend.delayMs = 700;
    await page.click('[data-action="clear-notifications"]');
    await page.waitForSelector('[data-action="clear-notifications"] .spinner');
    assert(await page.isDisabled('[data-action="clear-notifications"]'), 'notification clear disables while pending');
    await page.waitForSelector('#view >> text=No announcements yet');
    backend.delayMs = 0;
    assert(backend.notifications.length === 1, 'clear hides announcements for this member without deleting history');

    console.log('Guest sees their own pick-up & drop');
    assert(await visible(page, '#bottom-nav'), 'guests get a Schedule + My Travel nav');
    assert(!(await visible(page, '[data-tab="pickups"]')) && !(await visible(page, '[data-tab="members"]')), 'no admin tabs for guests');
    await page.click('[data-tab="travel"]');
    await page.waitForSelector('#view >> text=Verma family');
    assert(await page.isVisible('text=Pick-up on arrival') && await page.isVisible('text=Drop on departure'), 'own pick-up and drop shown');
    assert(await page.isVisible('#view a[href="tel:+919000000000"]'), 'family contact is one tap to call');
    assert((await page.textContent('#account-label')) === 'Atithi', 'legacy Viewer role shown as Atithi');
    assert(await page.evaluate(() => !localStorage.getItem('evt.credential') && !!sessionStorage.getItem('evt.credential')),
      'ID token kept in sessionStorage only');
    assert(await page.evaluate(() => !/eyJ|idToken/.test(JSON.stringify(localStorage))), 'no token material in localStorage');
    assert(await page.evaluate(() => Object.keys(window.EventApp).sort((a, b) => a.localeCompare(b)).join() === 'decodeJwt,escapeHtml,safePicture,WhatsApp'),
      'no app state exposed on window');
    assert((await page.evaluate(() => window.__cspViolations)).length === 0, 'no CSP violations');

    console.log('Admin + Members tab');
    await page.close();
    page = await newPage(browser, backend);
    await page.waitForSelector('#fake-gsi');
    await signIn(page, 'admin@gmail.com');
    await enter(page);
    assert(!(await page.$('#tour-root')), 'no tour for a member who already completed it');
    assert((await page.textContent('#app-title-text')) === 'Test Fest', 'full event name in the header');
    const tint = await page.evaluate(() => { const el = document.getElementById('warm-tint'); const c = el && getComputedStyle(el); return c && { pe: c.pointerEvents, blend: c.mixBlendMode, pos: c.position }; });
    assert(tint && tint.pe === 'none' && tint.blend === 'multiply' && tint.pos === 'fixed', 'a fixed, click-through multiply tint covers the app');
    assert(!(await visible(page, '[data-tab="travel"]')), 'admins use Pick & Drop instead of My Travel');
    await page.waitForSelector('[data-tab="members"]:not(.hidden)');

    console.log('Admin manages group labels');
    await page.click('[data-tab="members"]');
    assert(await page.isVisible('[data-section="member-search"]'), 'member search has a dedicated card');
    assert((await page.textContent('[data-section="member-search"]')).includes('Find a member'),
      'member search has a visible label');
    assert((await page.textContent('[data-member-search-count]')).includes('2 of 2'),
      'member search initially reports every member');
    assert(await page.locator('[data-member-name]').count() === 2, 'member cards show the saved names');
    assert(await page.evaluate(() => [...document.querySelectorAll('#view li')].filter((li) => li.querySelector('[data-member-name]'))
      .every((li) => !!(li.querySelector('[data-member-name]').compareDocumentPosition([...li.querySelectorAll('p')].find((p) => p.textContent.includes('Added by'))) & Node.DOCUMENT_POSITION_FOLLOWING))),
    'the name bullet comes before "Added by"');
    assert((await page.textContent('[data-member-name]')).includes('Host Admin'), 'the Google name captured on sign-in is shown');
    await page.fill('[data-action="member-search"]', 'verma');
    assert((await page.textContent('[data-member-search-count]')).includes('1 of 2'), 'member search also matches saved names');
    await page.fill('[data-action="member-search"]', 'atithi');
    assert((await page.textContent('[data-member-search-count]')).includes('0 of 2'),
      'member search ignores role text');
    await page.fill('[data-action="member-search"]', 'min@');
    assert((await page.textContent('[data-member-search-count]')).includes('1 of 2'),
      'member search partially matches email addresses');
    assert(await page.isVisible('[data-action="member-search-clear"]'), 'a search query exposes a clear action');
    await page.click('[data-action="member-search-clear"]');
    assert(await page.inputValue('[data-action="member-search"]') === '', 'Clear resets member search');
    assert(await page.locator('[data-action="member-search"]').evaluate((input) => input === document.activeElement),
      'Clear returns focus to member search');
    console.log('Admin onboards a Google Form sign-up');
    assert(await page.isVisible('[data-section="form-signups"] [data-action="load-form-responses"]'), 'form sign-ups card offers a load button');
    await page.click('[data-action="load-form-responses"]');
    await page.waitForSelector('[data-form-row="5"]');
    const formText = await page.textContent('[data-form-row="5"]');
    assert(formText.includes('The Rao Family') && formText.includes('a@gmail.com') && formText.includes('Contact number ignored'),
      'sign-up shows the family, their emails and any data warnings');
    assert((await page.textContent('[data-section="form-signups"]')).includes('1 already onboarded'), 'already-onboarded sign-ups are summarised');
    assert((await page.textContent('[data-action="onboard-form"]')).includes('Onboard 3 people'), 'onboard button states how many people will be added');
    for (const label of ['Bride Side', 'Groom Side']) {
      await page.fill('form[data-action="add-group"] input[name="label"]', label);
      await page.click('form[data-action="add-group"] button[type="submit"]');
      await page.waitForSelector(`[data-section="form-signups"] input[name="groups"][value="${label}"]`);
    }
    const defaultChecked = await page.$$eval('[data-form-row="5"] input[name="groups"]:checked', (els) => els.map((e) => e.value));
    assert(defaultChecked.join() === 'Bride Side,Groom Side', 'each sign-up starts with every active group ticked');
    await page.uncheck('[data-form-row="5"] input[name="groups"][value="Bride Side"]');
    await page.click('[data-action="onboard-form"]');
    await page.waitForSelector('[data-section="form-signups"] >> text=Everyone has been onboarded');
    assert(backend.onboarded.join() === '5|rao@gmail.com', 'onboarding sends the row and primary email');
    assert(JSON.stringify(backend.onboardGroups) === '["Groom Side"]', 'onboarding sends the groups chosen for that entry');

    const inviteSection = await page.$eval('[data-section="member-invite"]', (section) => {
      const style = getComputedStyle(section);
      return { text: section.textContent, borderWidth: style.borderTopWidth, backgroundImage: style.backgroundImage };
    });
    assert(inviteSection.text.includes('Invite a member') && inviteSection.borderWidth !== '0px' &&
      inviteSection.backgroundImage !== 'none',
    'member invitation is presented as a distinct, labelled section');
    backend.failNextAction = 'addGroup';
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Retry label');
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('#toast-root >> text=Simulated request failure.');
    assert(await page.inputValue('form[data-action="add-group"] input[name="label"]') === 'Retry label',
      'failed label submission preserves its draft');
    assert(!(await page.isDisabled('form[data-action="add-group"] button[type="submit"]')),
      'failed label submission restores the button');
    backend.delayMs = 700;
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('form[data-action="add-group"] button[type="submit"] .spinner');
    assert(await page.isDisabled('form[data-action="add-group"] button[type="submit"]'), 'label submit disables while pending');
    assert(await page.getAttribute('form[data-action="add-group"] button[type="submit"]', 'aria-busy') === 'true' &&
      (await page.textContent('form[data-action="add-group"] button[type="submit"] .sr-only')).includes('Working: Add'),
    'pending label button remains named and announces its busy state');
    assert(await page.inputValue('form[data-action="add-group"] input[name="label"]') === 'Retry label',
      'pending label submission preserves its draft');
    await page.waitForSelector('#view >> text=Retry label');
    assert(await page.inputValue('form[data-action="add-group"] input[name="label"]') === '',
      'successful label submission clears its draft');
    backend.delayMs = 0;
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Submitted label');
    backend.delayMs = 700;
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('form[data-action="add-group"] button[type="submit"] .spinner');
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Newer label draft');
    await page.waitForSelector('#view >> text=Submitted label');
    assert(await page.inputValue('form[data-action="add-group"] input[name="label"]') === 'Newer label draft',
      'successful label submission preserves a newer draft entered while pending');
    backend.delayMs = 0;
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Family');
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('#view >> text=Family');
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Hosts');
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('#view >> text=Hosts');
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Friends');
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('#view >> text=Friends');
    await page.fill('form[data-action="add-group"] input[name="label"]', 'Cousins');
    await page.click('form[data-action="add-group"] button[type="submit"]');
    await page.waitForSelector('#view >> text=Cousins');
    backend.delayMs = 700;
    await page.click('[data-action="archive-group"][data-label="Cousins"]');
    await page.waitForSelector('[data-action="archive-group"][data-label="Cousins"] .spinner');
    assert(await page.isDisabled('[data-action="archive-group"][data-label="Cousins"]'), 'archive button disables while pending');
    await page.waitForSelector('#view >> text=(archived)');
    backend.delayMs = 0;
    assert(backend.groupCatalog.some((g) => g.label === 'Cousins' && g.status === 'Archived'), 'group label can be archived from Members & access');
    const viewerGroups = page.locator('[data-member-groups][data-email="viewer@gmail.com"]');
    assert(!(await viewerGroups.getAttribute('open')), 'member groups are collapsed by default');
    assert(!(await viewerGroups.locator('[data-action="save-member-groups"]').isVisible()),
      'collapsed groups hide their editor and save action');
    assert(await page.locator('select[data-action="set-role"][data-email="viewer@gmail.com"]').isVisible(),
      'member role remains visible while groups are collapsed');
    assert((await viewerGroups.locator('summary').textContent()).includes('Groups') &&
      (await viewerGroups.locator('summary').textContent()).includes('0 assigned'),
    'group summary reports the saved assignment count');
    await viewerGroups.locator('summary').click();
    assert(await viewerGroups.locator('[data-action="save-member-groups"]').isVisible(),
      'group disclosure reveals the existing editor');
    await page.fill('[data-action="member-search"]', 'admin');
    assert(!(await page.locator('[data-member-groups][data-email="viewer@gmail.com"]').count()),
      'member search can temporarily hide an expanded group editor');
    await page.click('[data-action="member-search-clear"]');
    assert(await page.locator('[data-member-groups][data-email="viewer@gmail.com"]').getAttribute('open') !== null,
      'an expanded group editor remains open after filtering it out and restoring it');

    console.log('Admin creates a ceremony and an arrival from the app');
    await page.click('[data-tab="control"]');
    assert((await page.textContent('[data-tab="control"]')).trim() === 'Event Control', 'tab renamed to Event Control');
    await page.click('[data-tab="control"]');
    const firstEventControl = page.locator('[data-event-control][data-id="1"]');
    assert(!(await firstEventControl.getAttribute('open')), 'event controls are collapsed by default');
    const firstEventSummary = await firstEventControl.locator('summary').innerText();
    assert(firstEventSummary.includes('Event 1') && firstEventSummary.includes('Welcome')
      && firstEventSummary.includes('Hall') && firstEventSummary.includes('Upcoming')
      && firstEventSummary.includes('Everyone'),
    'collapsed event summary keeps its schedule, location, audience and status visible');
    assert(!(await firstEventControl.locator('[data-action="open-broadcast"]').isVisible()),
      'event actions stay hidden until the card is expanded');
    await firstEventControl.locator('summary').click();
    assert(await firstEventControl.locator('[data-action="open-broadcast"]').isVisible(),
      'expanding an event reveals its actions');
    const eventControlBox = await firstEventControl.boundingBox();
    const broadcastButtonBox = await firstEventControl.locator('[data-action="open-broadcast"]').boundingBox();
    assert(eventControlBox && broadcastButtonBox
      && broadcastButtonBox.x - eventControlBox.x >= 14
      && eventControlBox.x + eventControlBox.width
        - (broadcastButtonBox.x + broadcastButtonBox.width) >= 14,
    'expanded event actions retain horizontal spacing inside the card');
    await page.click('[data-action="add-event"]');
    await page.fill('#modal-root input[name="title"]', 'Haldi');
    assert((await page.getAttribute('#modal-root input[name="day"]', 'type')) === 'date', 'day is a date picker');
    await page.fill('#modal-root input[name="day"]', '2027-01-23');
    await page.fill('#modal-root input[name="time"]', '19:05');
    await page.fill('#modal-root input[name="location"]', 'Lawn');
    await page.fill('#modal-root input[name="mapLink"]', 'javascript:alert(1)');
    await page.click('#modal-root [data-modal="confirm"]');
    assert(await page.isVisible('#modal-root [role="dialog"]'), 'non-Maps link rejected');
    await page.fill('#modal-root input[name="mapLink"]', 'https://maps.app.goo.gl/abc123');
    await page.check('#modal-root input[name="groups"][value="Family"]');
    await page.check('#modal-root input[name="groups"][value="Hosts"]');
    backend.failNextAction = 'addEvent';
    await page.click('#modal-root [data-modal="confirm"]');
    await page.waitForSelector('#toast-root >> text=Simulated request failure.');
    assert(await page.isVisible('#modal-root [role="dialog"]') &&
      await page.inputValue('#modal-root input[name="title"]') === 'Haldi' &&
      await page.isChecked('#modal-root input[name="groups"][value="Hosts"]'),
    'failed modal submission preserves its form draft');
    backend.delayMs = 700;
    await page.click('#modal-root [data-modal="confirm"]');
    await page.waitForSelector('#modal-root [data-modal="confirm"] .spinner');
    assert(await page.isDisabled('#modal-root [data-modal="confirm"]'), 'modal submit disables while pending');
    assert(await page.inputValue('#modal-root input[name="title"]') === 'Haldi', 'pending modal submit preserves form values');
    await page.waitForSelector('#view >> text=Haldi');
    backend.delayMs = 0;
    assert(backend.itinerary.some((e) => e.title === 'Haldi' && e.day === 'Sat, Jan 23' && e.time === '7:05 PM' && e.mapLink === 'https://maps.app.goo.gl/abc123' && e.groups.join() === 'Family,Hosts'), 'event created with date, map link and multiple audience groups');
    assert(!(await page.$('#modal-root [role="dialog"]')), 'create modal closed');
    assert(await page.locator('[data-event-control][data-id="1"]').getAttribute('open') !== null,
      'expanded event controls remain open after a rerender');
    await page.locator('[data-event-control][data-id="2"] summary').click();

    await page.uncheck('[data-action="event-groups"][data-id="2"][value="Hosts"]');
    backend.delayMs = 700;
    await page.click('[data-action="save-event-groups"][data-id="2"]');
    await page.waitForSelector('[data-action="save-event-groups"][data-id="2"] .spinner');
    assert(await page.isDisabled('[data-action="save-event-groups"][data-id="2"]'), 'event audience save disables while pending');
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-action="save-event-groups"][data-id="2"]');
      return button && !button.disabled;
    });
    backend.delayMs = 0;
    assert(backend.itinerary.find((e) => e.id === '2').groups.join() === 'Family', 'event audience update saves selected groups');

    backend.delayMs = 700;
    await page.click('[data-action="delete-event"][data-id="1"]');
    await page.waitForSelector('[data-action="delete-event"][data-id="1"] .spinner');
    assert(await page.isDisabled('[data-action="delete-event"][data-id="1"]'), 'delete button disables while pending');
    await page.waitForSelector('#view >> text=Welcome', { state: 'detached' });
    backend.delayMs = 0;
    assert(!backend.itinerary.some((e) => e.title === 'Welcome') && backend.itinerary.find((e) => e.title === 'Haldi').id === '1', 'event deleted and later IDs shifted');

    await page.click('[data-action="add-event"]');
    await page.fill('#modal-root input[name="title"]', 'Hosts only');
    await page.fill('#modal-root input[name="day"]', '2027-01-24');
    await page.check('#modal-root input[name="groups"][value="Hosts"]');
    await page.click('#modal-root [data-modal="confirm"]');
    await page.waitForSelector('#view >> text=Hosts only');
    backend.delayMs = 700;
    backend.failEventPush = true;
    await page.selectOption('select[data-action="set-status"][data-id="1"]', 'Live');
    const eventWhatsAppPopupPromise = page.waitForEvent('popup');
    await page.click('#modal-root [data-modal="confirm"]');
    const eventWhatsAppPopup = await eventWhatsAppPopupPromise;
    await page.waitForSelector('#toast-root >> text=push delivery failed');
    const eventPushFailureToast = await page.locator('#toast-root').textContent();
    assert(!eventPushFailureToast.includes('Simulated OneSignal failure.'),
      'event push failure toast does not expose provider diagnostics');
    await eventWhatsAppPopup.close();
    await page.selectOption('select[data-action="set-status"][data-id="1"]', 'Completed');
    await page.waitForSelector('[role="status"][aria-label="Updating event status"] .spinner');
    assert(await page.isDisabled('select[data-action="set-status"][data-id="1"]'), 'event status select disables while pending');
    await page.waitForFunction(() => document.querySelector('select[data-action="set-status"][data-id="1"]')?.value === 'Completed');
    backend.delayMs = 0;
    await page.click('#refresh-btn');
    await page.waitForFunction(() => document.querySelector('#refresh-btn')?.getAttribute('aria-busy') === 'false');
    assert(await page.evaluate(() => {
      const cache = JSON.parse(localStorage.getItem('evt.data'));
      return cache.groupSafe === true && cache.itinerary.every((event) => !event.groups?.length);
    }), 'offline schedule cache excludes every group-restricted ceremony');
    await page.evaluate(() => {
      const cache = JSON.parse(localStorage.getItem('evt.data'));
      cache.savedAt = new Date(Date.now() - (15 * 60 * 1000 - 500)).toISOString();
      localStorage.setItem('evt.data', JSON.stringify(cache));
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    await page.waitForSelector('#view >> text=Hosts only', { state: 'detached' });
    const membersTab = await page.$('[data-tab="members"]');
    assert(!membersTab || !(await membersTab.isVisible()), 'going offline immediately hides restricted events and admin controls');
    await page.waitForFunction(() => !localStorage.getItem('evt.data'), null, { timeout: 3000 });
    await page.waitForSelector('#view >> text=Haldi', { state: 'detached' });
    assert(true, 'offline cached schedule is removed when its 15-minute privacy window expires');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForSelector('#view >> text=Hosts only');

    await page.click('[data-tab="pickups"]');
    await page.click('[data-action="add-pickup"]');
    await page.click('#modal-root [data-modal="confirm"]');
    assert(await page.isVisible('#modal-root [role="dialog"]'), 'modal stays open when the name is missing');
    await page.fill('#modal-root input[name="name"]', 'Sharma family');
    await page.fill('#modal-root input[name="members"]', '4');
    await page.click('#modal-root [data-modal="confirm"]');
    await page.waitForSelector('#view >> text=Sharma family');
    assert(backend.logistics.some((g) => g.name === 'Sharma family' && g.members === '4' && g.pickupStatus === 'Pending'), 'arrival created');

    console.log('Admin edits travel and tracks drops');
    await page.click('[data-action="edit-pickup"][data-id="G1"]');
    assert((await page.inputValue('#modal-root input[name="arrival"]')) === '2027-01-22T14:30', 'edit form prefilled with the arrival');
    assert((await page.inputValue('#modal-root select[name="mode"]')) === 'Train', 'mode prefilled');
    await page.selectOption('#modal-root select[name="mode"]', 'Plane');
    await page.click('#modal-root [data-modal="confirm"]');
    await page.waitForSelector('#modal-root [role="dialog"]', { state: 'detached' });
    const verma = backend.logistics.find((g) => g.id === 'G1');
    assert(verma.mode === 'Plane' && verma.arrival === '2027-01-22T14:30' && verma.email === 'viewer@gmail.com', 'travel edited, other fields kept');
    assert(await page.isVisible(`a[data-whatsapp-contact="G1"][href="https://wa.me/919876543210"]`), 'travel cards expose a WhatsApp chat link beside the call action');
    await page.click('[data-action="logistics-mode"][data-value="gift"]');
    assert(!(await page.isVisible('[data-action="add-pickup"]')), 'Gift mode hides the add-travel action');
    assert(!(await page.isVisible('[data-whatsapp-contact="G1"]')), 'Gift mode hides the WhatsApp chat link');
    await page.waitForSelector('[data-action="increment-gift"][data-id="G1"]');
    assert((await page.textContent('[data-action="increment-gift"][data-id="G1"]')).includes('Gift One'), 'gift tab offers a Gift One button');
    await page.click('[data-action="increment-gift"][data-id="G1"]');
    await page.waitForSelector('[data-action="decrement-gift"][data-id="G1"]');
    assert(backend.logistics.find((g) => g.id === 'G1').giftCount === 1, 'gift count increments for the family travel row');
    assert((await page.textContent('[data-gift-progress]'))?.includes('1 families gifted'), 'gift progress identifies the number of families already gifted');
    assert((await page.getAttribute('[data-gift-progress]', 'data-gift-progress')) === '1:2', 'gift progress uses one default gift per family as the target');
    assert((await page.textContent('[data-action="increment-gift"][data-id="G1"]')).includes('Gift one more'), 'given gifts offer the Gift one more action');
    await page.click('[data-action="increment-gift"][data-id="G1"]');
    await page.waitForFunction(() => document.querySelector('[data-gift-progress]')?.getAttribute('data-gift-progress') === '2:3');
    assert((await page.textContent('[data-gift-progress]'))?.includes('1 families gifted'), 'extra gifts on one family keep the family count at one');
    assert(await page.isVisible('[data-action="decrement-gift"][data-id="G1"]'), 'Remove one appears after a gift is given');
    await page.click('[data-action="decrement-gift"][data-id="G1"]');
    await page.waitForFunction(() => document.querySelector('[data-gift-progress]')?.getAttribute('data-gift-progress') === '1:2');
    await page.click('[data-action="decrement-gift"][data-id="G1"]');
    await page.waitForFunction(() => !document.querySelector('[data-action="decrement-gift"][data-id="G1"]'));
    assert(backend.logistics.find((g) => g.id === 'G1').giftCount === 0, 'Remove one decrements the family gift count');
    await page.click('[data-action="logistics-mode"][data-value="drop"]');
    await page.waitForSelector('[data-action="toggle-dropoff"][data-id="G2"]');
    backend.delayMs = 700;
    await page.click('[data-action="toggle-dropoff"][data-id="G2"]');
    await page.waitForSelector('[data-action="toggle-dropoff"][data-id="G2"] .spinner');
    assert(await page.isDisabled('[data-action="toggle-dropoff"][data-id="G2"]'), 'drop status button disables while pending');
    await page.waitForSelector('[data-action="toggle-dropoff"][data-id="G2"][data-next="Pending"]');
    backend.delayMs = 0;
    assert(backend.logistics.find((g) => g.id === 'G2').dropStatus === 'Dropped Off', 'drop marked done');

    await page.click('[data-tab="members"]');
    await page.waitForSelector('text=Members & access');
    assert(await page.isVisible('text=tour skipped'), 'admins can see who skipped the tour');
    assert(await page.isDisabled('select[data-email="admin@gmail.com"]'), 'own role select disabled');
    assert(await page.isDisabled('[data-action="remove-member"][data-email="admin@gmail.com"]'), 'own remove disabled');
    if ((await page.locator('[data-member-groups][data-email="viewer@gmail.com"]').getAttribute('open')) === null) {
      await page.locator('[data-member-groups][data-email="viewer@gmail.com"] summary').click();
    }
    await page.check('input[data-action="member-groups"][data-email="viewer@gmail.com"][value="Family"]');
    await page.check('input[data-action="member-groups"][data-email="viewer@gmail.com"][value="Friends"]');
    backend.delayMs = 700;
    await page.click('button[data-action="save-member-groups"][data-email="viewer@gmail.com"]');
    await page.waitForSelector('button[data-action="save-member-groups"][data-email="viewer@gmail.com"] .spinner');
    assert(await page.isDisabled('button[data-action="save-member-groups"][data-email="viewer@gmail.com"]'),
      'member group save disables while pending');
    await page.waitForFunction(() => document.querySelector('input[data-action="member-groups"][data-email="viewer@gmail.com"][value="Friends"]')?.checked);
    await page.waitForFunction(() => !document.querySelector('button[data-action="save-member-groups"][data-email="viewer@gmail.com"]')?.disabled);
    backend.delayMs = 0;
    assert(backend.members.find((m) => m.email === 'viewer@gmail.com').groups.join() === 'Family,Friends', 'multiple member groups saved');
    const groupPage = await newPage(browser, backend);
    await groupPage.waitForSelector('#fake-gsi');
    await signIn(groupPage, 'viewer@gmail.com');
    await enter(groupPage);
    await groupPage.waitForSelector('#view >> text=Haldi');
    assert(!(await groupPage.isVisible('#view >> text=Hosts only')), 'guest only sees ceremonies for their group and everyone');
    await groupPage.close();

    console.log('Guests see only their audience plus everyone');
    const audienceBackend = makeBackend();
    audienceBackend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus = 'Pending';
    audienceBackend.members[1].groups = ['Group A'];
    audienceBackend.itinerary.push(
      { id: '2', day: 'Fri', time: '11:00', title: 'Group A event', location: 'Hall A', mapLink: '', status: 'Upcoming', groups: ['Group A'] },
      { id: '3', day: 'Fri', time: '12:00', title: 'Group B event', location: 'Hall B', mapLink: '', status: 'Upcoming', groups: ['Group B'] },
    );
    audienceBackend.notifications.push(
      { id: 'n2', at: new Date().toISOString(), title: 'Group A notice', message: 'For A', eventId: '2', groups: ['Group A'] },
      { id: 'n3', at: new Date().toISOString(), title: 'Group B notice', message: 'For B', eventId: '3', groups: ['Group B'] },
    );
    audienceBackend.ignoreAudienceFilters = true;
    const audiencePage = await newPage(browser, audienceBackend);
    await audiencePage.waitForSelector('#fake-gsi');
    await signIn(audiencePage, 'viewer@gmail.com');
    await enter(audiencePage);
    await audiencePage.waitForSelector('#view >> text=Group A event');
    let audienceText = await audiencePage.textContent('#view');
    assert(audienceText.includes('Group A event') && audienceText.includes('Welcome') &&
      !audienceText.includes('Group B event'),
    'schedule shows matching-group and everyone events, but hides other-group events');
    await audiencePage.click('[data-tour="skip"]');
    await audiencePage.waitForSelector('#tour-root', { state: 'detached' });
    await audiencePage.click('[data-tab="notifications"]');
    await audiencePage.waitForSelector('#view >> text=Group A notice');
    audienceText = await audiencePage.textContent('#view');
    assert(audienceText.includes('Group A notice') && audienceText.includes('Live now: Welcome') &&
      !audienceText.includes('Group B notice'),
    'notifications show matching-group and everyone notices, but hide other-group notices');
    const noticeTitles = await audiencePage.$$eval('#view article h3', (nodes) => nodes.map((n) => n.textContent.trim()));
    assert(noticeTitles[0] === 'Group A notice' && noticeTitles.at(-1) === 'Live now: Welcome',
      `notices are listed newest first, oldest last (got ${noticeTitles.join(' | ')})`);
    await audiencePage.close();

    console.log('Notification click opens Notices without onboarding overlays');
    const notificationClickBackend = makeBackend();
    notificationClickBackend.exposeNoticeMetadataToGuests = true;
    notificationClickBackend.notifications[0].pushStatus = 'Failed: OneSignal REST error details';
    const notificationClickPage = await newPage(browser, notificationClickBackend, '?open=notifications');
    await notificationClickPage.waitForSelector('#fake-gsi');
    await signIn(notificationClickPage, 'viewer@gmail.com');
    await notificationClickPage.waitForFunction(() => !document.querySelector('#account-btn')?.classList.contains('hidden'));
    assert(!(await notificationClickPage.$('#welcome-splash')), 'notification click skips the welcome animation');
    assert(await notificationClickPage.$eval('#bottom-nav [aria-current="page"]', (button) => button.dataset.tab === 'notifications'),
      'notification click opens the Notices tab');
    assert(!(await notificationClickPage.$('#tour-root')), 'notification click does not cover notices with the first-use tour');
    assert(!(await notificationClickPage.locator('#view').innerText()).includes('OneSignal REST error details'),
      'guest never sees internal OneSignal push errors');
    await notificationClickPage.close();

    console.log('Tour completion stays busy and can recover from an error');
    const tourRetryBackend = makeBackend();
    tourRetryBackend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus = 'Pending';
    const tourRetryPage = await newPage(browser, tourRetryBackend);
    await tourRetryPage.waitForSelector('#fake-gsi');
    await signIn(tourRetryPage, 'viewer@gmail.com');
    await enter(tourRetryPage);
    await tourRetryPage.waitForSelector('#tour-root');
    tourRetryBackend.failNextAction = 'completeTour';
    tourRetryBackend.delayMs = 700;
    await tourRetryPage.click('[data-tour="skip"]');
    await tourRetryPage.waitForSelector('[data-tour="skip"] .spinner');
    assert(await tourRetryPage.isDisabled('[data-tour="skip"]'), 'skip control disables while completion is pending');
    await tourRetryPage.waitForSelector('#toast-root >> text=Simulated request failure.');
    assert(await tourRetryPage.isVisible('#tour-root') &&
      !(await tourRetryPage.isDisabled('[data-tour="skip"]')) &&
      !(await tourRetryPage.evaluate(() => sessionStorage.getItem('evt.tour.viewer@gmail.com'))),
    'failed completion keeps tour open and allows retry without a local completion marker');
    tourRetryBackend.delayMs = 0;
    await tourRetryPage.click('[data-tour="skip"]');
    await tourRetryPage.waitForSelector('#tour-root', { state: 'detached' });
    assert(tourRetryBackend.tourCalls.length === 2 && tourRetryBackend.members.find((m) => m.email === 'viewer@gmail.com').tourStatus === 'Skipped',
      'completion retry records the first successful skip');
    await tourRetryPage.close();

    await page.locator('[data-member-invite] summary').click();
    assert(await page.locator('[data-member-invite]').getAttribute('open') !== null, 'member invite card expands on demand');
    await page.fill('#new-member-email', 'New.Guest@Gmail.com');
    await page.selectOption('form[data-action="add-member"] select[name="role"]', 'Atithi');
    await page.check('form[data-action="add-member"] input[name="groups"][value="Family"]');
    backend.delayMs = 700;
    await page.click('form[data-action="add-member"] button[type="submit"]');
    await page.waitForSelector('form[data-action="add-member"] button[type="submit"] .spinner');
    assert(await page.isDisabled('form[data-action="add-member"] button[type="submit"]'), 'member invite disables while pending');
    assert(await page.inputValue('#new-member-email') === 'New.Guest@Gmail.com' &&
      await page.isChecked('form[data-action="add-member"] input[name="groups"][value="Family"]'),
    'pending member invite preserves email and group draft');
    await page.fill('#new-member-email', 'Another.Guest@Gmail.com');
    await page.uncheck('form[data-action="add-member"] input[name="groups"][value="Family"]');
    await page.check('form[data-action="add-member"] input[name="groups"][value="Friends"]');
    await page.waitForSelector('text=new.guest@gmail.com');
    backend.delayMs = 0;
    assert(backend.members.some((m) => m.email === 'new.guest@gmail.com' && m.role === 'Atithi'), 'member added (lower-cased) as Atithi');
    assert(await page.inputValue('#new-member-email') === 'Another.Guest@Gmail.com' &&
      await page.isChecked('form[data-action="add-member"] input[name="groups"][value="Friends"]'),
    'successful member invite preserves a newer draft entered while pending');

    backend.delayMs = 700;
    await page.selectOption('select[data-email="new.guest@gmail.com"]', 'Admin');
    await page.waitForSelector('select[data-email="new.guest@gmail.com"] + [role="status"] .spinner');
    assert(await page.isDisabled('select[data-email="new.guest@gmail.com"]'), 'role select disables while pending');
    await page.waitForFunction(() => document.querySelector('select[data-email="new.guest@gmail.com"]')?.value === 'Admin');
    backend.delayMs = 0;
    assert(backend.members.find((m) => m.email === 'new.guest@gmail.com').role === 'Admin', 'role changed to Admin');

    backend.delayMs = 700;
    await page.click('[data-action="remove-member"][data-email="viewer@gmail.com"]');
    await page.waitForSelector('[data-action="remove-member"][data-email="viewer@gmail.com"] .spinner');
    assert(await page.isDisabled('[data-action="remove-member"][data-email="viewer@gmail.com"]'), 'remove button disables while pending');
    await page.waitForFunction(() => !document.querySelector('[data-action="remove-member"][data-email="viewer@gmail.com"]'));
    backend.delayMs = 0;
    assert(!backend.members.some((m) => m.email === 'viewer@gmail.com'), 'member removed');

    assert(backend.audit.length >= 10 && backend.audit.every((a) => a.startsWith('admin@gmail.com|') && /\|\d{4}-\d\d-\d\dT/.test(a)),
      'every admin call carried userEmail + timestamp');

    console.log('Background refresh stays quiet while explicit refresh remains visible');
    backend.delayMs = 700;
    const backgroundResponse = page.waitForResponse((response) => response.url().includes('script.google.com') &&
      response.request().postData()?.includes('"action":"session"'));
    const backgroundRequest = page.waitForRequest((request) => request.url().includes('script.google.com') &&
      request.postData()?.includes('"action":"session"'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await backgroundRequest;
    assert(await page.getAttribute('#refresh-btn', 'aria-busy') === 'false' &&
      await page.textContent('#sync-indicator') !== 'Syncing…',
    'visibility refresh does not show the global loading indicator');
    assert(!(await page.$('form[data-action="add-group"] button .spinner')) &&
      !(await page.$('[data-action="delete-event"] .spinner')),
    'background refresh does not show mutation spinners');
    await backgroundResponse;

    await page.click('#refresh-btn');
    await page.waitForFunction(() => document.querySelector('#refresh-btn')?.getAttribute('aria-busy') === 'true');
    assert(await page.textContent('#sync-indicator') === 'Syncing…', 'explicit refresh keeps its existing loading indicator');
    assert(!(await page.$('form[data-action="add-group"] button .spinner')) &&
      !(await page.$('[data-action="delete-event"] .spinner')) &&
    !(await page.$('[role="status"][aria-label="Updating event status"] .spinner')) &&
    !(await page.$('[role="status"][aria-label="Updating member"] .spinner')),
    'background refresh does not show mutation spinners');
    await page.waitForFunction(() => document.querySelector('#refresh-btn')?.getAttribute('aria-busy') === 'false');
    backend.delayMs = 0;

    console.log('Welcome plays again every time the app is opened');
    await page.reload();
    await page.waitForSelector('#welcome-splash');
    assert(true, 'welcome splash on reopen');
    await enter(page);

    console.log('Sign-out during an in-flight sync stays signed out (race regression)');
    backend.delayMs = 800;
    await page.click('#refresh-btn');
    await page.click('#account-btn');
    await page.click('[data-modal="signout"]');
    await page.waitForTimeout(1300);
    backend.delayMs = 0;
    assert(await page.evaluate(() => window.__oneSignalLog.at(-1) === 'logout'), 'sign-out clears the OneSignal member identity');
    assert(await page.isVisible('#fake-gsi'), 'gate still shown after stale response lands');
    assert(!(await visible(page, '#bottom-nav')), 'admin nav not restored');
    assert(await page.evaluate(() => !localStorage.getItem('evt.data') && !localStorage.getItem('evt.credential')), 'cache not re-written');

    console.log('Removed viewer is locked out on next visit');
    await page.close();
    page = await newPage(browser, backend);
    await page.waitForSelector('#fake-gsi');
    await signIn(page, 'viewer@gmail.com');
    await page.waitForSelector('text=Access not granted');
    assert(true, 'removed member denied');

    console.log('Sign-out before OneSignal initializes clears the pending identity');
    const delayedPushPage = await newPage(browser, backend, '?delayPush=1');
    await delayedPushPage.waitForSelector('#fake-gsi');
    await signIn(delayedPushPage, 'admin@gmail.com');
    await enter(delayedPushPage);
    await delayedPushPage.click('#account-btn');
    await delayedPushPage.click('[data-modal="signout"]');
    await delayedPushPage.waitForSelector('#fake-gsi');
    await delayedPushPage.evaluate(() => window.__releasePushInit());
    await delayedPushPage.waitForFunction(() => window.__oneSignalLog.at(-1) === 'logout');
    assert(await delayedPushPage.evaluate(() => !window.__oneSignalLog.some((x) => x.startsWith('login:'))), 'initialization after sign-out never logs the prior member in');
    await delayedPushPage.close();

    console.log('Expired sessions clear the OneSignal identity');
    const expiredPage = await newPage(browser, backend);
    await expiredPage.waitForSelector('#fake-gsi');
    await signIn(expiredPage, 'admin@gmail.com');
    await enter(expiredPage);
    await expiredPage.waitForFunction(() => window.__oneSignalLog.some((x) => x.startsWith('login:')));
    backend.expireNext = true;
    await expiredPage.click('#refresh-btn');
    await expiredPage.waitForSelector('#fake-gsi');
    assert(await expiredPage.evaluate(() => window.__oneSignalLog.at(-1) === 'logout'), 'expired authentication drops the prior OneSignal identity');
    await expiredPage.close();

    console.log('Offline schedule cache expires to limit stale audience data');
    const offlineCachePage = await newPage(browser, backend);
    await offlineCachePage.waitForSelector('#fake-gsi');
    await signIn(offlineCachePage, 'admin@gmail.com');
    await enter(offlineCachePage);
    await offlineCachePage.evaluate(() => {
      const cache = JSON.parse(localStorage.getItem('evt.data'));
      cache.savedAt = new Date(Date.now() - 16 * 60 * 1000).toISOString();
      localStorage.setItem('evt.data', JSON.stringify(cache));
      sessionStorage.removeItem('evt.credential');
    });
    await offlineCachePage.addInitScript(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
    await offlineCachePage.reload();
    await offlineCachePage.waitForSelector('#fake-gsi');
    assert(await offlineCachePage.evaluate(() => !localStorage.getItem('evt.data')), 'expired offline cache is discarded instead of restoring stale events');
    await offlineCachePage.close();

    console.log('Clickjacking: app refuses to render inside a cross-origin frame');
    await page.close();
    page = await newPage(browser, backend);
    await page.goto(`http://127.0.0.1:${PORT}/attacker.html`); // different origin; 404 body is fine
    await page.setContent(`<iframe src="http://localhost:${PORT}/index.html?framed=1" width="400" height="400"></iframe>`);
    await page.waitForTimeout(1500);
    const framed = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('framed=1'));
    const bustedOut = page.url().includes('framed=1');
    const rendered = framed ? await framed.evaluate(() => !!document.querySelector('#view')) : false;
    assert(bustedOut || (framed && !rendered), 'framed copy is blanked or busted out');

    console.log('\nALL PASSED');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
