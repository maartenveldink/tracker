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


// --- More reminder kinds (TODO 9) -----------------------------------------------------------
// Server mirror of `dueReminders` in src/features/training/lib/reminderTypes.ts (TODO 8): keep
// the two in step. Kinds: training (`reminderDue`, above), habits, weigh, streak, weekReview.
// The server only decides *whether* a push goes out; the push has no payload and the service
// worker builds the text from local data.

const NEW_KINDS = ['habits', 'weigh', 'streak', 'weekReview'];
const KINDS = ['training'].concat(NEW_KINDS);
const MIN_STREAK_WEEKS = 2;
const DEFAULTS = {
  habitsTime: '20:00',
  weighDay: 0,
  weighTime: '08:00',
  streakDay: 4,
  streakTime: '18:00',
  weekReviewDay: 6,
  weekReviewTime: '19:00',
};
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayOr(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= 6 ? value : fallback;
}

function timeOr(value, fallback) {
  return typeof value === 'string' && TIME_RE.test(value) ? value : fallback;
}

/** Normalised reminder part of the settings row `data` (as `normalizeReminderSettings` in the app). */
function normalizeKindSettings(s) {
  s = s && typeof s === 'object' ? s : {};
  return {
    reminderEnabled: s.reminderEnabled === true,
    reminderDays: normalizeDays(s.reminderDays),
    reminderTime: normalizeTime(s.reminderTime),
    habitsReminderEnabled: s.habitsReminderEnabled === true,
    habitsReminderTime: timeOr(s.habitsReminderTime, DEFAULTS.habitsTime),
    weighReminderEnabled: s.weighReminderEnabled === true,
    weighReminderDay: dayOr(s.weighReminderDay, DEFAULTS.weighDay),
    weighReminderTime: timeOr(s.weighReminderTime, DEFAULTS.weighTime),
    streakReminderEnabled: s.streakReminderEnabled === true,
    streakReminderDay: dayOr(s.streakReminderDay, DEFAULTS.streakDay),
    streakReminderTime: timeOr(s.streakReminderTime, DEFAULTS.streakTime),
    weekReviewReminderEnabled: s.weekReviewReminderEnabled === true,
    weekReviewReminderDay: dayOr(s.weekReviewReminderDay, DEFAULTS.weekReviewDay),
    weekReviewReminderTime: timeOr(s.weekReviewReminderTime, DEFAULTS.weekReviewTime),
  };
}

function timePassed(minutes, time) {
  const m = TIME_RE.exec(time);
  return !!m && minutes >= Number(m[1]) * 60 + Number(m[2]);
}

/** Day arithmetic on `YYYY-MM-DD` keys (UTC so DST never shifts a day). null for an invalid key. */
function dayToUtc(day) {
  const m = typeof day === 'string' ? DAY_RE.exec(day) : null;
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function utcToDay(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function addDays(day, n) {
  return utcToDay(dayToUtc(day) + n * 86400000);
}

/** Monday of the week of `day` and the next Monday (exclusive). Mirror of `weekBounds`. */
function weekRange(day) {
  const weekday = (new Date(dayToUtc(day)).getUTCDay() + 6) % 7;
  const start = addDays(day, -weekday);
  return { start: start, end: addDays(start, 7) };
}

/** Mirror of `isScheduledOn` (habits/lib/schedule.ts) for the local day `day` (`YYYY-MM-DD`). */
function isScheduledOn(schedule, day) {
  const ms = dayToUtc(day);
  if (!schedule || ms === null) return false;
  const date = new Date(ms);
  switch (schedule.kind) {
    case 'daily':
      return true;
    case 'interval': {
      const anchor = dayToUtc(schedule.anchor);
      if (anchor === null) return false;
      const diff = Math.round((ms - anchor) / 86400000);
      return diff >= 0 && schedule.everyDays >= 1 && diff % schedule.everyDays === 0;
    }
    case 'weekdays':
      return Array.isArray(schedule.days) && schedule.days.indexOf((date.getUTCDay() + 6) % 7) !== -1;
    case 'monthdays':
      return Array.isArray(schedule.days) && schedule.days.indexOf(date.getUTCDate()) !== -1;
    default:
      return false;
  }
}

/** Mirror of `isHabitDone`. */
function isHabitDone(habit, value) {
  if (typeof value !== 'number') return false;
  if (habit.type === 'count') return value >= Math.max(1, habit.target == null ? 1 : habit.target);
  if (habit.type === 'amount') return habit.target != null ? value >= habit.target : value > 0;
  return value >= 1;
}

/**
 * Habits scheduled on `day` and not done yet (`countOpenHabits`). `habits`: data of the not
 * deleted, not archived habits (`{ id, type, target, schedule }`); `logs`: data of the not
 * deleted habit logs of that day (`{ habitId, date, value }`).
 */
function countOpenHabits(habits, logs, day) {
  const value = {};
  for (const l of logs) if (l && l.date === day) value[l.habitId] = l.value;
  return habits.filter((h) => isScheduledOn(h.schedule, day) && !isHabitDone(h, value[h.id])).length;
}

/** A `YYYY-MM-DD` date in the Monday-Sunday week of `day` (`hasWeightInWeek`). */
function hasWeightInWeek(dates, day) {
  const range = weekRange(day);
  return dates.some((d) => typeof d === 'string' && d >= range.start && d < range.end);
}

/** `streakFacts`: `startedAts` = ISO strings of completed, not deleted trainings; weeks are local. */
function streakFacts(startedAts, day, utcOffsets) {
  const range = weekRange(day);
  const weekKeys = {};
  let trainedThisWeek = false;
  for (const iso of startedAts) {
    const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
    if (!Number.isFinite(ms)) continue;
    const local = localParts(ms, utcOffsets).day;
    weekKeys[weekRange(local).start] = true;
    if (local >= range.start && local < range.end) trainedThisWeek = true;
  }
  let streakWeeks = 0;
  let cursor = addDays(range.start, -7);
  while (weekKeys[cursor]) {
    streakWeeks++;
    cursor = addDays(cursor, -7);
  }
  return { streakWeeks: streakWeeks, trainedThisWeek: trainedThisWeek };
}

/** `remindedKinds` column text -> plain object `{ kind: 'YYYY-MM-DD' }` (empty when unset or malformed). */
function parseReminded(text) {
  try {
    const value = JSON.parse(text || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_) {
    return {};
  }
}

/**
 * Kinds that are due for one subscription right now (`dueReminders`).
 * input: { now, settings (settings row data), utcOffsets,
 *          reminded: { training, habits, weigh, streak, weekReview } = local day of the last push per kind,
 *          getFacts(day, candidates) -> { lastTrainedAt, openHabitsCount, weighedThisWeek, streakWeeks,
 *                               trainedThisWeek } }
 * `getFacts` is only called when a kind is on, its day/time has come and it was not pushed today,
 * so a quiet minute costs no queries. Returns { kinds, day }; `day` is the local day to store.
 */
function dueKinds(input) {
  const today = localParts(input.now, input.utcOffsets);
  const s = normalizeKindSettings(input.settings);
  const reminded = input.reminded || {};
  const fresh = (k) => reminded[k] !== today.day;
  const candidates = [];
  if (s.reminderEnabled && fresh('training') && s.reminderDays.indexOf(today.weekday) !== -1 && timePassed(today.minutes, s.reminderTime)) {
    candidates.push('training');
  }
  if (s.habitsReminderEnabled && fresh('habits') && timePassed(today.minutes, s.habitsReminderTime)) candidates.push('habits');
  if (s.weighReminderEnabled && fresh('weigh') && today.weekday === s.weighReminderDay && timePassed(today.minutes, s.weighReminderTime)) {
    candidates.push('weigh');
  }
  if (s.streakReminderEnabled && fresh('streak') && today.weekday === s.streakReminderDay && timePassed(today.minutes, s.streakReminderTime)) {
    candidates.push('streak');
  }
  if (
    s.weekReviewReminderEnabled &&
    fresh('weekReview') &&
    today.weekday === s.weekReviewReminderDay &&
    timePassed(today.minutes, s.weekReviewReminderTime)
  ) {
    candidates.push('weekReview');
  }
  const out = { kinds: [], day: today.day };
  if (candidates.length === 0) return out;
  const f = input.getFacts(today.day, candidates) || {};
  const trained = typeof f.lastTrainedAt === 'string' ? Date.parse(f.lastTrainedAt) : NaN;
  for (const k of candidates) {
    let ok = true;
    if (k === 'training') ok = !(Number.isFinite(trained) && localParts(trained, input.utcOffsets).day === today.day);
    else if (k === 'habits') ok = f.openHabitsCount > 0;
    else if (k === 'weigh') ok = f.weighedThisWeek === false;
    else if (k === 'streak') ok = f.streakWeeks >= MIN_STREAK_WEEKS && f.trainedThisWeek === false;
    if (ok) out.kinds.push(k);
  }
  return out;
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
  KINDS,
  NEW_KINDS,
  MIN_STREAK_WEEKS,
  normalizeKindSettings,
  weekRange,
  isScheduledOn,
  isHabitDone,
  countOpenHabits,
  hasWeightInWeek,
  streakFacts,
  dueKinds,
  parseReminded,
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
