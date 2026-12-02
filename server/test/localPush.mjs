// Local end-to-end check of the push reminders (TODO 4b + 9) against a REAL PocketBase
// binary, with a local "push service": an HTTPS echo server that stands in for
// fcm.googleapis.com. Not part of `npm test` (needs the binary and openssl):
//
//   PB_BIN=/path/to/pocketbase node server/test/localPush.mjs
//
// How the push reaches the echo server: the cron posts to the real allowlisted host
// (https://fcm.googleapis.com/...). The PocketBase process runs with HTTPS_PROXY pointing
// at a tiny CONNECT proxy that sends every tunnel to the echo server, and SSL_CERT_FILE
// pointing at a throw-away certificate for that host, so nothing leaves the machine.
// Everything lives in a temp dir, nothing in the repo is touched.
//
// Not covered (cannot be done here): a real push service and a real phone/browser.
import { spawn, execFileSync } from 'node:child_process';
import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { connect } from 'node:net';
import { mkdtempSync, readFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';

const PB_BIN = process.env.PB_BIN;
if (!PB_BIN) throw new Error('Set PB_BIN to a PocketBase 0.28.x binary');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'tracker-push-'));
const PB_PORT = 18090;
const BASE = `http://127.0.0.1:${PB_PORT}`;

// --- fake push service -------------------------------------------------------------------
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=fcm.googleapis.com',
  '-addext', 'subjectAltName=DNS:fcm.googleapis.com', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem')], { stdio: 'ignore' });
const pushes = [];
const echo = createHttps({ key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) }, (req, res) => {
  let size = 0;
  req.on('data', (c) => (size += c.length));
  req.on('end', () => {
    pushes.push({ path: req.url, bodyBytes: size, hasAuth: /^vapid /i.test(req.headers.authorization || ''), ttl: req.headers.ttl });
    res.statusCode = req.url.includes('/gone') ? 410 : 201;
    res.end();
  });
});
await new Promise((r) => echo.listen(18443, '127.0.0.1', r));
const proxy = createHttp();
proxy.on('connect', (req, client, head) => {
  const upstream = connect(18443, '127.0.0.1', () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});
await new Promise((r) => proxy.listen(18444, '127.0.0.1', r));

// --- PocketBase ----------------------------------------------------------------------------
cpSync(join(root, 'pb_hooks'), join(work, 'pb_hooks'), { recursive: true });
cpSync(join(root, 'pb_migrations'), join(work, 'pb_migrations'), { recursive: true });
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pubJwk = publicKey.export({ format: 'jwk' });
const vapid = {
  VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(pubJwk.x, 'base64url'), Buffer.from(pubJwk.y, 'base64url')]).toString('base64url'),
  VAPID_PRIVATE_KEY: privateKey.export({ format: 'jwk' }).d,
};
const ADMIN = { email: 'admin@example.org', password: 'admin-password-123' };
const common = ['--dir', join(work, 'pb_data'), '--hooksDir', join(work, 'pb_hooks'), '--migrationsDir', join(work, 'pb_migrations')];
execFileSync(PB_BIN, ['superuser', 'upsert', ADMIN.email, ADMIN.password, ...common], { stdio: 'ignore' });

let pb = null;
async function start(withKeys) {
  pb = spawn(PB_BIN, ['serve', `--http=127.0.0.1:${PB_PORT}`, ...common], {
    env: {
      PATH: process.env.PATH,
      HTTPS_PROXY: 'http://127.0.0.1:18444',
      SSL_CERT_FILE: join(work, 'cert.pem'),
      TRACKER_ALLOW_SIGNUP: 'true',
      ...(withKeys ? vapid : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  pb.stdout.on('data', (d) => { log += d; if (process.env.DEBUG) process.stderr.write(d); });
  pb.stderr.on('data', (d) => { log += d; if (process.env.DEBUG) process.stderr.write(d); });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('PocketBase did not start:\n' + log);
}
async function stop() {
  pb.kill();
  await new Promise((r) => pb.once('exit', r));
}
async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok && !(method === 'POST' && path.startsWith('/api/crons'))) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

// --- helpers -------------------------------------------------------------------------------
const results = [];
function check(name, ok) {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
}
const iso = (d) => d.toISOString();
const now = new Date();
const today = iso(now).slice(0, 10);
const weekday = (now.getUTCDay() + 6) % 7; // device offset table is UTC (0), so UTC day = local day
const dayAgo = (n) => iso(new Date(now.getTime() - n * 86400000));
const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - weekday));
const weeksAgo = (n) => iso(new Date(monday.getTime() - n * 7 * 86400000 + 3 * 86400000 + 10 * 3600000)); // Thursday of that week

let admin, user, userId, subId;
async function login() {
  admin = (await api('/api/collections/_superusers/auth-with-password', { method: 'POST', body: { identity: ADMIN.email, password: ADMIN.password } })).token;
  await api('/api/collections/users/records', { method: 'POST', token: admin, body: { username: 'tester', password: 'tester-pass-123', passwordConfirm: 'tester-pass-123' } }).catch(() => {});
  const auth = await api('/api/collections/users/auth-with-password', { method: 'POST', body: { identity: 'tester', password: 'tester-pass-123' } });
  user = auth.token;
  userId = auth.record.id;
}
const put = (collection, data, extra = {}) =>
  api(`/api/collections/${collection}/records`, { method: 'POST', token: admin, body: { user: userId, data, clientUpdatedAt: Date.now(), deleted: false, ...extra } });
async function setSettings(data) {
  const rows = await api(`/api/collections/settings/records?filter=${encodeURIComponent(`user="${userId}"`)}`, { token: admin });
  if (rows.items.length) await api(`/api/collections/settings/records/${rows.items[0].id}`, { method: 'PATCH', token: admin, body: { data } });
  else await put('settings', data);
}
async function wipe(collection) {
  const rows = await api(`/api/collections/${collection}/records?perPage=200`, { token: admin });
  for (const r of rows.items) await api(`/api/collections/${collection}/records/${r.id}`, { method: 'DELETE', token: admin });
}
async function resetReminded() {
  await api(`/api/collections/push_subscriptions/records/${subId}`, { method: 'PATCH', token: admin, body: { lastRemindedOn: '', remindedKinds: {} } });
}
async function cron() {
  const before = pushes.length;
  await api('/api/crons/trainingReminders', { method: 'POST', token: admin });
  await new Promise((r) => setTimeout(r, 400));
  return pushes.length - before;
}
const ALL_OFF = {};
const habit = { name: 'H', type: 'boolean', schedule: { kind: 'daily' }, order: 0, archived: false };

try {
  await start(true);
  await login();
  const sub = await api('/api/tracker/push/subscribe', { method: 'POST', token: user, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', utcOffsets: [[0, 0]] } });
  check('subscribe works', sub.ok === true);
  subId = (await api('/api/collections/push_subscriptions/records', { token: admin })).items[0].id;
  const sr = (await api(`/api/collections/push_subscriptions/records/${subId}`, { token: admin }));
  check('migration added remindedKinds', 'remindedKinds' in sr);

  // 1. habits open -> push; same day again -> no second push
  await setSettings({ habitsReminderEnabled: true, habitsReminderTime: '00:00' });
  const h1 = (await put('habits', { ...habit, id: 'h1' })).id;
  check('habits open -> 1 push', (await cron()) === 1);
  check('push has no payload and is signed', pushes.at(-1).bodyBytes === 0 && pushes.at(-1).hasAuth);
  check('same day again -> no duplicate', (await cron()) === 0);

  // 2. all habits done -> none
  await resetReminded();
  await put('habit_logs', { id: 'l1', habitId: 'h1', date: today, value: 1 });
  check('all habits done -> no push', (await cron()) === 0);
  await wipe('habit_logs');
  await api(`/api/collections/habits/records/${h1}`, { method: 'PATCH', token: admin, body: { data: { ...habit, id: 'h1', archived: true } } });
  check('archived habit does not count -> no push', (await cron()) === 0);
  await api(`/api/collections/habits/records/${h1}`, { method: 'PATCH', token: admin, body: { deleted: true } });
  check('deleted habit does not count -> no push', (await cron()) === 0);
  await wipe('habits');

  // 3. weigh
  await resetReminded();
  await setSettings({ weighReminderEnabled: true, weighReminderDay: weekday, weighReminderTime: '00:00' });
  check('not weighed this week -> push', (await cron()) === 1);
  await resetReminded();
  await put('body_weights', { id: 'w1', date: today, weightKg: 80 });
  check('already weighed -> no push', (await cron()) === 0);
  await wipe('body_weights');
  await resetReminded();
  await setSettings({ weighReminderEnabled: true, weighReminderDay: (weekday + 1) % 7, weighReminderTime: '00:00' });
  check('weigh on another day -> no push', (await cron()) === 0);

  // 4. week review on the chosen day
  await setSettings({ weekReviewReminderEnabled: true, weekReviewReminderDay: weekday, weekReviewReminderTime: '00:00' });
  check('week review on its day -> push', (await cron()) === 1);
  check('week review again -> no duplicate', (await cron()) === 0);
  await resetReminded();
  await setSettings({ weekReviewReminderEnabled: true, weekReviewReminderDay: (weekday + 3) % 7, weekReviewReminderTime: '00:00' });
  check('week review on another day -> no push', (await cron()) === 0);

  // 5. streak
  await resetReminded();
  await setSettings({ streakReminderEnabled: true, streakReminderDay: weekday, streakReminderTime: '00:00' });
  const wk = (startedAt) => ({ id: `t${startedAt}`, status: 'completed', startedAt });
  await put('workouts', wk(weeksAgo(1)));
  await put('workouts', wk(weeksAgo(2)));
  check('streak of 2 weeks, nothing this week -> push', (await cron()) === 1);
  await resetReminded();
  await put('workouts', wk(iso(now)));
  check('trained this week -> no push', (await cron()) === 0);
  await wipe('workouts');
  await resetReminded();
  await put('workouts', wk(weeksAgo(1)));
  check('streak of 1 week -> no push', (await cron()) === 0);

  // 6. training reminder unchanged + several kinds at once = ONE push
  await wipe('workouts');
  await resetReminded();
  const days = [0, 1, 2, 3, 4, 5, 6];
  await put('habits', { ...habit, id: 'h2' });
  await setSettings({
    reminderEnabled: true, reminderDays: days, reminderTime: '00:00',
    habitsReminderEnabled: true, habitsReminderTime: '00:00',
    weighReminderEnabled: true, weighReminderDay: weekday, weighReminderTime: '00:00',
    weekReviewReminderEnabled: true, weekReviewReminderDay: weekday, weekReviewReminderTime: '00:00',
  });
  check('4 kinds due at once -> exactly one push', (await cron()) === 1);
  const after = await api(`/api/collections/push_subscriptions/records/${subId}`, { token: admin });
  const k = typeof after.remindedKinds === 'string' ? JSON.parse(after.remindedKinds) : after.remindedKinds;
  check('every due kind was claimed for today', after.lastRemindedOn === today && k.habits === today && k.weigh === today && k.weekReview === today);
  check('and a second run sends nothing', (await cron()) === 0);

  // 7. subscribe with remindedKinds = card already shown today -> no push for that kind
  await resetReminded();
  await api('/api/tracker/push/subscribe', { method: 'POST', token: user, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', utcOffsets: [[0, 0]], remindedToday: true, remindedKinds: ['habits', 'weigh', 'weekReview', 'bogus'] } });
  check('local cards already shown -> no push', (await cron()) === 0);

  // 8. gone subscription is removed (410)
  await resetReminded();
  await api('/api/tracker/push/subscribe', { method: 'POST', token: user, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/gone', utcOffsets: [[0, 0]] } });
  await api('/api/collections/push_subscriptions/records/' + subId, { method: 'DELETE', token: admin });
  await cron();
  const left = await api('/api/collections/push_subscriptions/records', { token: admin });
  check('410 removes the subscription', left.items.length === 0);

  // 9. no VAPID keys -> everything off
  await stop();
  await start(false);
  await login();
  const off = await fetch(`${BASE}/api/tracker/push/subscribe`, { method: 'POST', headers: { Authorization: user, 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', utcOffsets: [[0, 0]] }) });
  check('without keys subscribe is refused (503)', off.status === 503);
  await api('/api/collections/push_subscriptions/records', { method: 'POST', token: admin, body: { user: userId, endpoint: 'https://fcm.googleapis.com/fcm/send/abc', utcOffsets: [[0, 0]] } });
  check('without keys the cron sends nothing', (await cron()) === 0);
} finally {
  if (pb) pb.kill();
  echo.close();
  proxy.close();
}
const failed = results.filter((r) => !r).length;
console.log(failed === 0 ? `\nAll ${results.length} checks passed` : `\n${failed} of ${results.length} checks FAILED`);
process.exit(failed === 0 ? 0 : 1);
