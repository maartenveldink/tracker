// Pure server rules for the `shared_workouts` collection (SHARE-S1).
// Contract: docs/shared-workout-format.md, sections 3.4-3.6.
//
// CommonJS without Node or PocketBase globals: the hooks in shareMaintenance.pb.js gather
// the data (auth id, existing workout, active-link count, now) and ask these functions.
// Tested in Node by server/test/shareRules.test.js (loaded via server/test/loadHookLib.js).
// Every *Error function returns a Dutch message for the user, or null when it is fine.

var HOUR_MS = 60 * 60 * 1000;
var DAY_MS = 24 * HOUR_MS;

var TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
var WORKOUT_ID_RE = /^[a-z0-9]{15}$/;

var MIN_EXPIRY_MS = HOUR_MS;
var MAX_EXPIRY_MS = 90 * DAY_MS;
/** Clock skew/latency between client and server: the window is widened by this on both ends. */
var EXPIRY_SLACK_MS = 5 * 60 * 1000;
var MAX_PAYLOAD_BYTES = 65536;
var MAX_TITLE = 80;
var ACTIVE_LINK_LIMIT = 50;
/** A link stays (showing the 410 page) for this long after it expired; then the cron removes it. */
var CLEANUP_GRACE_MS = DAY_MS;

var WORKOUT_MESSAGE = 'Deze training staat (nog) niet op de server. Synchroniseer en probeer het opnieuw.';

function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

function isValidWorkoutId(id) {
  return typeof id === 'string' && WORKOUT_ID_RE.test(id);
}

/** Epoch ms of a PocketBase (`YYYY-MM-DD HH:MM:SS.sssZ`) or ISO date string, else null. */
function parseInstant(value) {
  if (typeof value !== 'string' || value === '') return null;
  var ms = Date.parse(value.replace(' ', 'T'));
  return isFinite(ms) ? ms : null;
}

/** `YYYY-MM-DD HH:MM:SS.sssZ` (the format PocketBase stores and compares in filters). */
function formatInstant(ms) {
  return new Date(ms).toISOString().replace('T', ' ');
}

function expiresAtError(expiresAt, now) {
  var ms = parseInstant(expiresAt);
  if (ms === null) return 'Ongeldige vervaldatum.';
  if (ms < now + MIN_EXPIRY_MS - EXPIRY_SLACK_MS) return 'De link moet minstens 1 uur geldig zijn.';
  if (ms > now + MAX_EXPIRY_MS + EXPIRY_SLACK_MS) return 'De link mag hooguit 90 dagen geldig zijn.';
  return null;
}

/** UTF-8 byte length of a JS (UTF-16) string; no TextEncoder/Buffer in the JSVM. */
function utf8ByteLength(str) {
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/** Length in code points, like PocketBase's text-field max (an emoji counts as 1). */
function charCount(str) {
  return Array.from(str).length;
}

/** 1..80 characters (code points). */
function isValidTitle(title) {
  if (typeof title !== 'string') return false;
  var n = charCount(title);
  return n >= 1 && n <= MAX_TITLE;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Basic payload check (contract 2.4, "Server (S1)"): size, version and the base types of
 * title/date/totals/exercises. No field-by-field validation; unknown keys are ignored.
 * `raw` is the JSON text as stored.
 */
function payloadError(raw) {
  if (typeof raw !== 'string' || raw === '') return 'De samenvatting ontbreekt.';
  if (utf8ByteLength(raw) > MAX_PAYLOAD_BYTES) return 'De samenvatting is groter dan 64 KiB.';
  var p;
  try {
    p = JSON.parse(raw);
  } catch (_) {
    return 'De samenvatting is geen geldige JSON.';
  }
  if (!isPlainObject(p)) return 'De samenvatting is geen object.';
  if (p.v !== 1) return 'Onbekende versie van de samenvatting.';
  if (!isValidTitle(p.title)) return 'De samenvatting heeft geen geldige titel.';
  if (typeof p.date !== 'string') return 'De samenvatting heeft geen geldige datum.';
  if (!isPlainObject(p.totals)) return 'De samenvatting heeft geen totalen.';
  if (!Array.isArray(p.exercises)) return 'De samenvatting heeft geen oefeningen.';
  return null;
}

function activeLimitError(activeCount) {
  return activeCount >= ACTIVE_LINK_LIMIT ? 'Maximaal ' + ACTIVE_LINK_LIMIT + ' actieve links' : null;
}

/**
 * All create checks for a non-superuser request, first failure wins.
 * input: { authId, owner, token, workoutId, title, payloadRaw, expiresAt, now,
 *          activeCount (owner's links with expiresAt > now),
 *          workout: { user, deleted } | null (the `workouts` record with id = workoutId) }
 * A missing and a foreign workout give the same message, so nobody can probe ids.
 */
function createError(input) {
  if (typeof input.authId !== 'string' || input.authId === '') return 'Log in om een link te maken.';
  if (input.owner !== input.authId) return 'De eigenaar van de link moet de ingelogde gebruiker zijn.';
  if (!isValidToken(input.token)) return 'Ongeldig token.';
  if (!isValidWorkoutId(input.workoutId)) return 'Ongeldige training.';
  var w = input.workout;
  if (!w || w.user !== input.authId || w.deleted === true) return WORKOUT_MESSAGE;
  if (!isValidTitle(input.title)) return 'De titel moet 1 tot 80 tekens zijn.';
  var err = expiresAtError(input.expiresAt, input.now);
  if (err) return err;
  err = payloadError(input.payloadRaw);
  if (err) return err;
  return activeLimitError(input.activeCount);
}

/**
 * Records with `expiresAt` strictly before this may be removed by the daily cron (one day
 * of grace, so a just-expired link still shows the 410 page). PocketBase format, so it
 * compares correctly as a string in the SQL filter `expiresAt < {:cutoff}`.
 */
function cleanupCutoff(now) {
  return formatInstant(now - CLEANUP_GRACE_MS);
}

/**
 * A workout update removes its links when the record is a tombstone afterwards
 * (`deleted` false -> true, or a re-push of an existing tombstone; deleting nothing is fine).
 */
function shouldCascadeOnUpdate(deleted) {
  return deleted === true;
}

/**
 * Filter for the links of one workout of one owner (the cascade never touches another
 * owner's links, even with the same workoutId). For $app.findRecordsByFilter.
 */
function cascadeQuery(workoutId, owner) {
  if (!isValidWorkoutId(workoutId) || typeof owner !== 'string' || owner === '') return null;
  return {
    filter: 'workoutId = {:workoutId} && owner = {:owner}',
    params: { workoutId: workoutId, owner: owner },
  };
}

/**
 * Self-healing part of the cascade (daily cron): links whose workout of the same owner is
 * gone or a tombstone. Covers a cascade hook that failed. A link can only be created for an
 * existing, non-deleted workout of its owner, so this never hits a valid link.
 * For $dbx.exp() in findAllRecords on `shared_workouts`.
 */
var ORPHAN_SWEEP_SQL =
  'id IN (SELECT s.id FROM shared_workouts s LEFT JOIN workouts w ' +
  'ON w.id = s.workoutId AND w.user = s.owner WHERE w.id IS NULL OR w.deleted = TRUE)';

module.exports = {
  ACTIVE_LINK_LIMIT: ACTIVE_LINK_LIMIT,
  MAX_PAYLOAD_BYTES: MAX_PAYLOAD_BYTES,
  isValidToken: isValidToken,
  isValidWorkoutId: isValidWorkoutId,
  parseInstant: parseInstant,
  formatInstant: formatInstant,
  expiresAtError: expiresAtError,
  utf8ByteLength: utf8ByteLength,
  payloadError: payloadError,
  activeLimitError: activeLimitError,
  createError: createError,
  cleanupCutoff: cleanupCutoff,
  shouldCascadeOnUpdate: shouldCascadeOnUpdate,
  ORPHAN_SWEEP_SQL: ORPHAN_SWEEP_SQL,
  cascadeQuery: cascadeQuery,
};
