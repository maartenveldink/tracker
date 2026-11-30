// Pure rules of the training reminder push (TODO 4b). Tested in
// server/test/reminderRules.test.js. CommonJS, no PocketBase globals.
//
// `reminderDue` mirrors `shouldRemind` in src/features/training/lib/reminders.ts (keep the
// two in step): due on a chosen weekday once the local time has passed, not when a
// training was completed today, at most once per local day.
//
// Time zones: the JSVM (goja) has no IANA time zones (`toLocaleString` ignores `timeZone`,
// checked on 0.28.4) and the container runs in UTC. The device therefore uploads a small
// table of its UTC offsets (`utcOffsets`: [[fromEpochMs, minutesAheadOfUtc], ...], the
// moments its offset changes over the coming year, see src/lib/pushReminder.ts) with its
// subscription, refreshed whenever the app is opened. The server reads the local wall clock
// from that table, so DST is right without the app being opened at the changeover.

const DEFAULT_DAYS = [0, 2, 4];
const DEFAULT_TIME = '18:00';
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_OFFSETS = 50;
const MAX_ENDPOINT_LENGTH = 2048;
/** Per user; a browser profile has one subscription, so this is plenty. */
const MAX_SUBSCRIPTIONS_PER_USER = 10;

function normalizeTime(value) {
  return typeof value === 'string' && TIME_RE.test(value) ? value : DEFAULT_TIME;
}

function normalizeDays(value) {
  if (!Array.isArray(value)) return DEFAULT_DAYS.slice();
  const out = [];
  for (const d of value) {
    if (Number.isInteger(d) && d >= 0 && d <= 6 && out.indexOf(d) === -1) out.push(d);
  }
  return out.sort((a, b) => a - b);
}

/** Validated offset table, sorted by time; null when unusable (then the subscription is refused). */
function normalizeOffsets(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OFFSETS) return null;
  const out = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [from, minutes] = entry;
    if (!Number.isFinite(from) || !Number.isInteger(minutes) || Math.abs(minutes) > 18 * 60) continue;
    out.push([from, minutes]);
  }
  if (out.length === 0) return null;
  return out.sort((a, b) => a[0] - b[0]);
}

/** Minutes ahead of UTC at `ms`: the last entry that started at or before it, else the first. */
function offsetAt(table, ms) {
  if (!Array.isArray(table) || table.length === 0) return 0;
  let offset = table[0][1];
  for (const [from, minutes] of table) {
    if (from <= ms) offset = minutes;
    else break;
  }
  return offset;
}

function pad(n) {
  return n < 10 ? `0${n}` : String(n);
}

/** Local calendar day `YYYY-MM-DD`, weekday (0 = Monday … 6 = Sunday) and minutes since local midnight. */
function localParts(ms, table) {
  const local = new Date(ms + offsetAt(table, ms) * 60000);
  return {
    day: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    weekday: (local.getUTCDay() + 6) % 7,
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/**
 * Whether a reminder push is due for one subscription.
 * input: { now (epoch ms), reminderEnabled, reminderDays, reminderTime, utcOffsets,
 *          lastTrainedAt (ISO string of the newest completed training, or null),
 *          lastRemindedOn (local day `YYYY-MM-DD` of the last push to this subscription) }
 * Returns { due, day } where `day` is the local day to store as lastRemindedOn.
 */
function reminderDue(input) {
  const today = localParts(input.now, input.utcOffsets);
  const no = { due: false, day: today.day };
  if (input.reminderEnabled !== true) return no;
  if (input.lastRemindedOn === today.day) return no;
  if (normalizeDays(input.reminderDays).indexOf(today.weekday) === -1) return no;
  const m = TIME_RE.exec(normalizeTime(input.reminderTime));
  if (today.minutes < Number(m[1]) * 60 + Number(m[2])) return no;
  const trained = typeof input.lastTrainedAt === 'string' ? Date.parse(input.lastTrainedAt) : NaN;
  if (Number.isFinite(trained) && localParts(trained, input.utcOffsets).day === today.day) return no;
  return { due: true, day: today.day };
}

// Push services of the browsers that support Web Push. The server only ever posts to
// these, so a subscription cannot make it send requests to arbitrary (internal) hosts.
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
const PUSH_HOSTS = ['fcm.googleapis.com', 'web.push.apple.com'];

function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  const m = /^https:\/\/([a-z0-9.-]+)(?::443)?\//i.exec(endpoint);
  if (!m) return false;
  const host = m[1].toLowerCase();
  if (PUSH_HOSTS.indexOf(host) !== -1) return true;
  return PUSH_HOST_SUFFIXES.some((s) => host.length > s.length && host.slice(-s.length) === s);
}

/** VAPID `sub` claim: only `mailto:` or `https://` (Apple refuses anything else), else the fallback. */
function vapidSubject(value, fallback) {
  return typeof value === 'string' && /^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(value) ? value : fallback;
}

module.exports = {
  vapidSubject,
  DEFAULT_DAYS,
  DEFAULT_TIME,
  MAX_SUBSCRIPTIONS_PER_USER,
  normalizeOffsets,
  offsetAt,
  localParts,
  reminderDue,
  isAllowedPushEndpoint,
};
