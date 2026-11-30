// Public share page for a finished workout (`GET /s/{token}`, SHARE-S2).
// Contract: docs/shared-workout-format.md (payload = section 2, route = section 4).
//
// Pure CommonJS, no PocketBase globals and no Node APIs: it runs in the PocketBase
// JSVM (goja, loaded inside the handler of ../share.pb.js) and in Vitest
// (server/test/sharePage.test.js). goja has no Intl, so all Dutch formatting is
// done by hand.
//
// Safety rules (contract 2.4): the payload is read defensively through a whitelist
// (unknown keys are never looked at, so forbidden fields cannot leak), every number
// goes through Number() + isFinite, and every string is HTML-escaped before it is
// written. No payload value ends up in <style>, in a URL, or unescaped in an attribute;
// the only computed attribute values are numbers (bar widths) and fixed class names.

var DEFAULT_ORIGIN = 'https://tracker.app.maartenveldink.nl';
var OG_IMAGE_PATH = '/pwa-512x512.png';
var TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
var MINUS = '−';

var HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
};

var LIMITS = { exercises: 60, sets: 100, highlights: 60, muscles: 30 };

var DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
var MONTHS = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
];

// ---------------------------------------------------------------------------
// Escaping and defensive readers

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A trimmed string without control characters, capped at `max` (with …), or null. */
function str(v, max) {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  var s = v
    .replace(/[\u0000-\u001f\u007f]/g, '')
    // Invisible and bidi-control characters (no spoofing by reordering text on a public page).
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  if (s.length > max) {
    s = s.slice(0, max - 1);
    // Never leave half a surrogate pair behind.
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1);
    s += '…';
  }
  return s;
}

/** A finite number or null (strings are not accepted: the payload is JSON numbers). */
function num(v) {
  if (typeof v !== 'number') return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

/** A finite number with abs <= limit, rounded to one decimal, or null. */
function dec(v, limit) {
  var n = num(v);
  if (n === null || Math.abs(n) > limit) return null;
  return Math.round(n * 10) / 10;
}

function int(v, min, max) {
  var n = num(v);
  if (n === null || Math.floor(n) !== n || n < min || n > max) return null;
  return n;
}

function arr(v, limit) {
  return Array.isArray(v) ? v.slice(0, limit) : [];
}

// ---------------------------------------------------------------------------
// Dutch formatting (no Intl in goja)

function groupThousands(digits) {
  var out = '';
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += '.';
    out += digits.charAt(i);
  }
  return out;
}

/** 12450 -> "12.450", -1500 -> "−1.500". */
function formatInt(n) {
  var r = Math.round(n);
  var sign = r < 0 ? MINUS : '';
  return sign + groupThousands(String(Math.abs(r)));
}

/** At most one decimal, Dutch comma: 82.5 -> "82,5", 80 -> "80", 1000.5 -> "1.000,5". */
function formatDecimal(n) {
  var tenths = Math.round(Math.abs(n) * 10);
  var whole = Math.floor(tenths / 10);
  var frac = tenths % 10;
  var sign = n < 0 && tenths > 0 ? MINUS : '';
  return sign + groupThousands(String(whole)) + (frac ? ',' + frac : '');
}

/** "+5,6", "−1,1", "±0". */
function formatSigned(n) {
  var tenths = Math.round(n * 10);
  if (tenths === 0) return '±0';
  return (tenths > 0 ? '+' : MINUS) + formatDecimal(Math.abs(n));
}

/** Minutes -> "45 min" / "1:05 uur". */
function formatDuration(min) {
  if (min < 60) return min + ' min';
  var m = min % 60;
  return Math.floor(min / 60) + ':' + (m < 10 ? '0' : '') + m + ' uur';
}

function longDate(y, m, d) {
  var weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return DAYS[weekday] + ' ' + d + ' ' + MONTHS[m - 1] + ' ' + y;
}

/** "2026-11-27" -> "vrijdag 27 november 2026"; null for anything else or an impossible date. */
function formatDateLong(value) {
  if (typeof value !== 'string') return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  var y = Number(m[1]);
  var mo = Number(m[2]);
  var d = Number(m[3]);
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return longDate(y, mo, d);
}

/** Parses a PocketBase datetime ("2026-12-04 10:00:00.000Z") or ISO string to ms, or null. */
function parseInstant(value) {
  if (typeof value !== 'string' || !value) return null;
  var ms = Date.parse(value.replace(' ', 'T'));
  return isFinite(ms) ? ms : null;
}

/** Last Sunday of a month (0-based) at 01:00 UTC: the EU summer-time switch moment. */
function lastSundayUtc(year, month) {
  var last = new Date(Date.UTC(year, month + 1, 0, 1));
  return last.getTime() - last.getUTCDay() * 86400000;
}

/** An instant as a long Dutch date in Amsterdam time (CET/CEST), or null. */
function formatInstantDate(value) {
  var ms = parseInstant(value);
  if (ms === null) return null;
  var year = new Date(ms).getUTCFullYear();
  var summer = ms >= lastSundayUtc(year, 2) && ms < lastSundayUtc(year, 9);
  var local = new Date(ms + (summer ? 2 : 1) * 3600000);
  return longDate(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate());
}

function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

// ---------------------------------------------------------------------------
// Payload -> a clean view model (whitelist only)

function isStatus(v) {
  return v === 'improved' || v === 'same' || v === 'worse' || v === 'new';
}

function readSet(s) {
  if (!isObject(s)) return null;
  var n = int(s.n, 1, 1000);
  var weight = dec(s.weight, 1000);
  var reps = int(s.reps, 0, 1000);
  if (n === null || weight === null || weight < 0 || reps === null) return null;
  var side = s.side === 'left' || s.side === 'right' ? s.side : null;
  return { n: n, side: side, weight: weight, reps: reps };
}

function readExercise(e) {
  if (!isObject(e)) return null;
  var name = str(e.name, 80);
  if (!name) return null;
  var sets = [];
  arr(e.sets, LIMITS.sets).forEach(function (s) {
    var set = readSet(s);
    if (set) sets.push(set);
  });
  var status = isStatus(e.status) ? e.status : null;
  var superset = typeof e.superset === 'string' && /^[A-Z]$/.test(e.superset) ? e.superset : null;
  return {
    name: name,
    superset: superset,
    status: status,
    pr: e.pr === true,
    avg1RMKg: dec(e.avg1RMKg, 10000),
    avg1RMDeltaKg: dec(e.avg1RMDeltaKg, 10000),
    sets: sets,
  };
}

function readHighlights(h) {
  var prs = [];
  var improved = [];
  if (isObject(h)) {
    arr(h.prs, LIMITS.highlights).forEach(function (p) {
      if (!isObject(p)) return;
      var exercise = str(p.exercise, 80);
      if (exercise) prs.push({ exercise: exercise, oneRMKg: dec(p.oneRMKg, 10000), deltaKg: dec(p.deltaKg, 10000) });
    });
    arr(h.improved, LIMITS.highlights).forEach(function (p) {
      if (!isObject(p)) return;
      var exercise = str(p.exercise, 80);
      if (!exercise) return;
      var repsDelta = int(p.repsDelta, 1, 100000);
      improved.push({
        exercise: exercise,
        deltaKg: dec(p.deltaKg, 10000),
        repsDelta: repsDelta,
        volumeDeltaKg: int(p.volumeDeltaKg, -10000000, 10000000),
      });
    });
  }
  return { prs: prs, improved: improved };
}

function readMuscles(list) {
  var out = [];
  arr(list, LIMITS.muscles).forEach(function (m) {
    if (!isObject(m)) return;
    var name = str(m.name, 80);
    var volume = int(m.volumeKg, 0, 10000000);
    if (name && volume !== null) out.push({ name: name, volumeKg: volume });
  });
  // Stable descending sort by volume (the contract says the client sorts; be safe).
  return out
    .map(function (m, i) { return { m: m, i: i }; })
    .sort(function (a, b) { return b.m.volumeKg - a.m.volumeKg || a.i - b.i; })
    .map(function (x) { return x.m; });
}

/** `consistency` (all schemas together): each field on its own, out of range -> null. */
function readConsistency(c) {
  if (!isObject(c)) return null;
  var avg = num(c.avgPerWeek);
  var view = {
    streakWeeks: int(c.streakWeeks, 1, 1000),
    avgPerWeek: avg !== null && avg >= 0.05 && avg <= 100 ? Math.round(avg * 10) / 10 : null,
    windowWeeks: int(c.windowWeeks, 1, 8),
  };
  if (view.avgPerWeek === null || view.windowWeeks === null) {
    view.avgPerWeek = null;
    view.windowWeeks = null;
  }
  return view.streakWeeks !== null || view.avgPerWeek !== null ? view : null;
}

/** The renderable view of a payload, or null when it cannot be shown (-> 404 page). */
function readPayload(p) {
  if (!isObject(p) || p.v !== 1) return null;
  var title = str(p.title, 80);
  if (!title) return null;
  var exercises = [];
  arr(p.exercises, LIMITS.exercises).forEach(function (e) {
    var ex = readExercise(e);
    if (ex) exercises.push(ex);
  });
  if (!exercises.length) return null;

  var headline = null;
  if (isObject(p.headline)) {
    var hTitle = str(p.headline.title, 80);
    if (hTitle) {
      headline = { celebrate: p.headline.celebrate === true, title: hTitle, subline: str(p.headline.subline, 160) };
    }
  }

  var totals = isObject(p.totals) ? p.totals : {};
  var setsFromExercises = exercises.reduce(function (sum, e) { return sum + e.sets.length; }, 0);
  var sets = int(totals.sets, 0, 6000);
  var volume = int(totals.volumeKg, 0, 10000000);
  var exerciseCount = int(totals.exercises, 0, 60);
  var delta = isObject(p.delta) ? int(p.delta.volumeKg, -10000000, 10000000) : null;

  return {
    title: title,
    date: formatDateLong(p.date),
    durationMin: int(p.durationMin, 0, 1440),
    headline: headline,
    sets: sets !== null ? sets : setsFromExercises,
    volumeKg: volume,
    exerciseCount: exerciseCount !== null && exerciseCount > 0 ? exerciseCount : exercises.length,
    highlights: readHighlights(p.highlights),
    deltaVolumeKg: delta,
    consistency: readConsistency(p.consistency),
    // Legacy links (before `consistency`); only shown when there is no consistency.
    streak: int(p.streak, 2, 1000),
    weekCount: int(p.weekCount, 1, 50),
    exercises: exercises,
    muscles: readMuscles(p.muscleVolume),
    truncated: p.truncated === true,
  };
}

// ---------------------------------------------------------------------------
// Text pieces

function ogDescriptionOf(view) {
  var parts = [plural(view.exerciseCount, 'oefening', 'oefeningen')];
  if (view.volumeKg) parts.push(formatInt(view.volumeKg) + ' kg');
  else if (view.sets) parts.push(plural(view.sets, 'set', 'sets'));
  if (view.durationMin) parts.push(view.durationMin + ' min');
  var prs = view.highlights.prs.length;
  if (prs) parts.push(prs + ' ' + (prs === 1 ? 'persoonlijk record' : 'persoonlijke records'));
  var s = parts.join(' · ');
  return s.length > 200 ? s.slice(0, 199) + '…' : s;
}

/** og:description from a raw payload (empty string when the payload cannot be shown). */
function ogDescription(payload) {
  var view = readPayload(payload);
  return view ? ogDescriptionOf(view) : '';
}

function kg(n) {
  return formatDecimal(n) + ' kg';
}

/** "80 kg × 8", or "20 reps" without weight. */
function setText(weight, reps) {
  return weight > 0 ? kg(weight) + ' × ' + reps : reps + ' reps';
}

/**
 * Rows of an exercise: one per bilateral set, one per `n` for unilateral sets.
 * Returns [{ n, text }] in logging order.
 */
function setRows(sets) {
  var rows = [];
  var byN = {};
  sets.forEach(function (s) {
    if (!s.side) {
      rows.push({ n: s.n, parts: [s] });
      return;
    }
    var key = 'n' + s.n;
    var row = byN[key];
    if (!row || row.parts.some(function (p) { return p.side === s.side; })) {
      row = { n: s.n, parts: [] };
      byN[key] = row;
      rows.push(row);
    }
    row.parts.push(s);
  });
  return rows.map(function (row) {
    return { n: row.n, text: rowText(row.parts) };
  });
}

function rowText(parts) {
  if (parts.length === 1 && !parts[0].side) return setText(parts[0].weight, parts[0].reps);
  var ordered = parts.slice().sort(function (a, b) {
    return (a.side === 'left' ? 0 : 1) - (b.side === 'left' ? 0 : 1);
  });
  var label = function (p) { return p.side === 'left' ? 'L' : 'R'; };
  var sameWeight = ordered.every(function (p) { return p.weight === ordered[0].weight; });
  if (sameWeight) {
    var sides = ordered.map(function (p) { return label(p) + ' ' + p.reps; }).join(' · ');
    return ordered[0].weight > 0 ? kg(ordered[0].weight) + ' · ' + sides : sides;
  }
  return ordered.map(function (p) { return label(p) + ' ' + setText(p.weight, p.reps); }).join(' · ');
}

/** The neutral comparison line of an exercise card: { cls, text } or null. */
function comparison(ex) {
  if (ex.status === 'new') return { cls: 'cmp', text: 'Nog geen vorige sessie om mee te vergelijken.' };
  if (!ex.status) return null;
  var word = ex.status === 'improved' ? 'hoger dan' : ex.status === 'same' ? 'gelijk aan' : 'lager dan';
  var arrow = ex.status === 'improved' ? '↑ ' : ex.status === 'worse' ? '↓ ' : '';
  var text;
  if (ex.avg1RMKg !== null) {
    text = 'Gem. 1RM ' + kg(ex.avg1RMKg) + ', ' + word + ' vorige keer';
    if (ex.status !== 'same' && ex.avg1RMDeltaKg !== null && Math.round(ex.avg1RMDeltaKg * 10) !== 0) {
      text += ' (' + formatSigned(ex.avg1RMDeltaKg) + ' kg)';
    }
  } else {
    text = word.charAt(0).toUpperCase() + word.slice(1) + ' vorige keer';
  }
  return { cls: 'cmp ' + ex.status, arrow: arrow, text: text };
}

// ---------------------------------------------------------------------------
// HTML

var CSS = [
  ':root{color-scheme:dark;',
  '--color-bg:#0a0e1a;--color-surface:#131a2b;--color-line:#26324f;--color-text:#f1f4fb;',
  '--color-muted:#9aa6c2;--color-accent:#c8f135;--color-on-accent:#0a0e1a;--color-accent-2:#7c9cff;',
  '--color-accent-soft:#c8f13533;--color-worse:#ff7a59;',
  '--font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;',
  '--radius-chip:12px;--radius-row:14px;--radius-tile:18px;--radius-card:20px}',
  '*{box-sizing:border-box}',
  'html{background:var(--color-bg)}',
  'body{margin:0;background:var(--color-bg);color:var(--color-text);font-family:var(--font);',
  'font-size:14px;line-height:1.45;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}',
  'main{max-width: 560px;margin:0 auto;padding:24px 16px 32px}',
  'h1,h2,h3{margin:0;letter-spacing:-0.02em}',
  'h1{font-size:20px;font-weight:700}',
  'h2{margin:28px 0 8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--color-muted)}',
  'h3{font-size:14px;font-weight:600}',
  'p{margin:0}',
  'ul,ol{list-style:none;margin:0;padding:0}',
  '.eyebrow{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--color-muted)}',
  '.muted{color:var(--color-muted)}',
  '.small{font-size:12px}',
  '.date{margin-top:2px;font-size:12px;color:var(--color-muted)}',
  '.headline{margin-top:12px;display:flex;flex-direction:column;align-items:center;gap:4px;padding:16px;',
  'border-radius:var(--radius-card);text-align:center;background:var(--color-surface);border:1px solid var(--color-line)}',
  '.headline strong{font-size:26px;line-height:1.15;letter-spacing:-0.02em}',
  '.headline span{font-size:12px;color:var(--color-muted)}',
  '.headline.celebrate{background:var(--color-accent);color:var(--color-on-accent);border-color:var(--color-accent)}',
  '.headline.celebrate span{color:var(--color-on-accent);font-weight:600}',
  '.tiles{margin-top:12px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
  '.tile{padding:12px;border-radius:var(--radius-tile);background:var(--color-surface);border:1px solid var(--color-line);',
  'display:flex;flex-direction:column-reverse;gap:2px}',
  '.tile dt{font-size:11px;color:var(--color-muted)}',
  '.tile dd{margin:0;font-size:22px;font-weight:700;letter-spacing:-0.02em}',
  '.facts{margin-top:12px;display:flex;flex-direction:column;gap:4px;font-size:12px}',
  '.accent-2{color:var(--color-accent-2);font-weight:600}',
  '.stack{display:flex;flex-direction:column;gap:8px}',
  '.highlight,.card{padding:12px 16px;border-radius:var(--radius-row);background:var(--color-surface);border:1px solid var(--color-line)}',
  '.card{border-radius:var(--radius-card);padding:16px}',
  '.highlight .name{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}',
  '.highlight p{margin-top:4px;font-size:12px}',
  '.chip{display:inline-block;padding:2px 8px;border-radius:var(--radius-chip);font-size:11px;font-weight:600}',
  '.chip.pr{background:var(--color-accent);color:var(--color-on-accent)}',
  '.chip.up{border:1px solid var(--color-accent-2);color:var(--color-accent-2)}',
  '.badge{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:var(--radius-chip);font-size:11px;',
  'font-weight:700;vertical-align:1px;background:var(--color-accent);color:var(--color-on-accent)}',
  '.sets{margin-top:6px;display:flex;flex-direction:column;gap:2px;font-size:12px}',
  '.sets li{display:flex;gap:12px}',
  '.sets .n{width:48px;flex-shrink:0;color:var(--color-muted)}',
  '.cmp{margin-top:8px;font-size:11px;color:var(--color-muted)}',
  '.cmp.improved{color:var(--color-accent-2)}',
  '.cmp.worse{color:var(--color-worse)}',
  '.member+.member{margin-top:10px}',
  'table{margin-top:12px;width:100%;border-collapse:collapse;font-size:12px}',
  'th,td{padding:4px 8px 4px 0;text-align:left;vertical-align:top}',
  'th{font-size:11px;font-weight:600;color:var(--color-muted)}',
  'td:first-child,th:first-child{width:64px;color:var(--color-muted)}',
  '.bars li+li{margin-top:10px}',
  '.bar-label{display:flex;justify-content:space-between;gap:12px;font-size:12px}',
  '.track{margin-top:4px;height:8px;border-radius:4px;background:var(--color-line);overflow:hidden}',
  '.fill{height:100%;border-radius:4px;background:var(--color-accent-2)}',
  '.note{margin-top:16px;font-size:11px;color:var(--color-muted)}',
  'footer{margin-top:32px;text-align:center;font-size:11px;color:var(--color-muted)}',
  '.message{min-height:70vh;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:8px;text-align:center}',
  '.message h1{font-size:20px}',
].join('');

function documentHtml(title, headExtra, body) {
  return (
    '<!doctype html>\n' +
    '<html lang="nl">\n<head>\n' +
    '<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="robots" content="noindex,nofollow">\n' +
    '<meta name="referrer" content="no-referrer">\n' +
    '<meta name="theme-color" content="#0a0e1a">\n' +
    '<title>' + escapeHtml(title) + '</title>\n' +
    headExtra +
    '<style>' + CSS + '</style>\n' +
    '</head>\n<body>\n' + body + '\n</body>\n</html>\n'
  );
}

function metaTag(attr, key, value) {
  return '<meta ' + attr + '="' + key + '" content="' + escapeHtml(value) + '">\n';
}

function messagePage(text) {
  return documentHtml(
    'Tracker',
    '',
    '<main class="message"><p class="eyebrow">Tracker</p><h1>' + escapeHtml(text) + '</h1></main>',
  );
}

function renderExpiredPage() {
  return messagePage('Deze link is verlopen.');
}

function renderNotFoundPage() {
  return messagePage('Deze link bestaat niet (meer).');
}

function setListHtml(sets) {
  if (!sets.length) return '<p class="cmp">Geen sets voltooid</p>';
  return (
    '<ol class="sets">' +
    setRows(sets)
      .map(function (r) {
        return '<li><span class="n">Set ' + r.n + '</span><span>' + escapeHtml(r.text) + '</span></li>';
      })
      .join('') +
    '</ol>'
  );
}

function nameHtml(ex) {
  return '<h3>' + escapeHtml(ex.name) + (ex.pr ? ' <span class="badge">PR</span>' : '') + '</h3>';
}

function comparisonHtml(ex) {
  var c = comparison(ex);
  if (!c) return '';
  return '<p class="' + escapeHtml(c.cls) + '">' + escapeHtml((c.arrow || '') + c.text) + '</p>';
}

function exerciseCardHtml(ex) {
  return '<article class="card exercise">' + nameHtml(ex) + setListHtml(ex.sets) + comparisonHtml(ex) + '</article>';
}

/** Cell text of one member in one round (all its sets with that `n`). */
function roundCell(ex, n) {
  var sets = ex.sets.filter(function (s) { return s.n === n; });
  if (!sets.length) return '—';
  return setRows(sets).map(function (r) { return r.text; }).join(' / ');
}

function supersetHtml(label, members) {
  var rounds = [];
  members.forEach(function (m) {
    m.sets.forEach(function (s) {
      if (rounds.indexOf(s.n) === -1) rounds.push(s.n);
    });
  });
  rounds.sort(function (a, b) { return a - b; });
  var head =
    '<tr><th scope="col">Ronde</th>' +
    members.map(function (m) { return '<th scope="col">' + escapeHtml(m.name) + '</th>'; }).join('') +
    '</tr>';
  var body = rounds
    .map(function (n) {
      return (
        '<tr><td>Ronde ' + n + '</td>' +
        members.map(function (m) { return '<td>' + escapeHtml(roundCell(m, n)) + '</td>'; }).join('') +
        '</tr>'
      );
    })
    .join('');
  return (
    '<article class="card superset">' +
    '<p class="eyebrow">Superset ' + escapeHtml(label) + '</p>' +
    members
      .map(function (m) { return '<div class="member">' + nameHtml(m) + comparisonHtml(m) + '</div>'; })
      .join('') +
    (rounds.length ? '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>' : '') +
    '</article>'
  );
}

/** Exercises in order; adjacent ones with the same superset label become one block. */
function exercisesHtml(exercises) {
  var out = [];
  var i = 0;
  while (i < exercises.length) {
    var ex = exercises[i];
    var j = i + 1;
    if (ex.superset) {
      while (j < exercises.length && exercises[j].superset === ex.superset) j++;
    }
    if (j - i >= 2) out.push(supersetHtml(ex.superset, exercises.slice(i, j)));
    else out.push(exerciseCardHtml(ex));
    i = j;
  }
  return out.join('');
}

function highlightsHtml(h) {
  var rows = [];
  var byName = {};
  h.prs.forEach(function (p) {
    var row = { name: p.exercise, pr: p, improved: null };
    byName['k' + p.exercise] = row;
    rows.push(row);
  });
  h.improved.forEach(function (p) {
    var row = byName['k' + p.exercise];
    if (row && !row.improved) {
      row.improved = p;
      return;
    }
    rows.push({ name: p.exercise, pr: null, improved: p });
  });
  if (!rows.length) return '';
  var items = rows.map(function (r) {
    var html =
      '<li class="highlight"><div class="name"><h3>' + escapeHtml(r.name) + '</h3>' +
      (r.pr ? '<span class="chip pr">Persoonlijk record!</span>' : '<span class="chip up">Vooruitgang</span>') +
      '</div>';
    if (r.pr && r.pr.oneRMKg !== null) {
      html +=
        '<p>Geschat 1RM ' + escapeHtml(kg(r.pr.oneRMKg)) +
        (r.pr.deltaKg !== null
          ? ' <span class="accent-2">(' + escapeHtml(formatSigned(r.pr.deltaKg)) + ' kg op je vorige record)</span>'
          : '') +
        '</p>';
    }
    if (r.improved) {
      var parts = [];
      if (r.improved.deltaKg !== null && r.improved.deltaKg > 0) {
        parts.push('Gem. 1RM ' + formatSigned(r.improved.deltaKg) + ' kg');
      }
      if (r.improved.repsDelta) parts.push('+' + plural(r.improved.repsDelta, 'herhaling', 'herhalingen'));
      if (r.improved.volumeDeltaKg !== null) parts.push(formatSigned(r.improved.volumeDeltaKg) + ' kg volume');
      if (parts.length) html += '<p class="muted">' + escapeHtml(parts.join(' · ') + ' t.o.v. vorige keer') + '</p>';
    }
    return html + '</li>';
  });
  return '<section aria-label="Hoogtepunten"><h2>Hoogtepunten</h2><ul class="stack">' + items.join('') + '</ul></section>';
}

function musclesHtml(muscles) {
  if (!muscles.length) return '';
  var max = muscles.reduce(function (m, x) { return Math.max(m, x.volumeKg); }, 0) || 1;
  var items = muscles.map(function (m) {
    var pct = Math.max(2, Math.min(100, Math.round((m.volumeKg / max) * 100)));
    return (
      '<li><div class="bar-label"><span>' + escapeHtml(m.name) + '</span><span class="muted">' +
      formatInt(m.volumeKg) + ' kg</span></div>' +
      '<div class="track" aria-hidden="true"><div class="fill" style="width: ' + pct + '%"></div></div></li>'
    );
  });
  return '<section aria-label="Volume per spiergroep"><h2>Volume per spiergroep</h2><ul class="bars">' + items.join('') + '</ul></section>';
}

/**
 * The full share page for a payload, or null when the payload cannot be shown
 * (wrong version, no title, no exercises): the caller then serves the 404 page.
 * options: { origin, token, expiresAt } (origin from publicOrigin(); token already validated).
 */
function renderSharePage(payload, options) {
  var view = readPayload(payload);
  if (!view) return null;
  var o = options || {};
  var origin = publicOrigin(o.origin);
  var url = origin + '/s/' + (isValidToken(o.token) ? o.token : '');
  var image = origin + OG_IMAGE_PATH;
  var description = ogDescriptionOf(view);

  var head =
    metaTag('name', 'description', description) +
    metaTag('property', 'og:type', 'website') +
    metaTag('property', 'og:site_name', 'Tracker') +
    metaTag('property', 'og:locale', 'nl_NL') +
    metaTag('property', 'og:url', url) +
    metaTag('property', 'og:title', view.title) +
    metaTag('property', 'og:description', description) +
    metaTag('property', 'og:image', image) +
    metaTag('property', 'og:image:width', '512') +
    metaTag('property', 'og:image:height', '512') +
    metaTag('property', 'og:image:alt', 'Tracker') +
    metaTag('name', 'twitter:card', 'summary') +
    metaTag('name', 'twitter:title', view.title) +
    metaTag('name', 'twitter:description', description) +
    metaTag('name', 'twitter:image', image);

  var hero =
    '<section aria-label="Training klaar">' +
    '<p class="eyebrow">Training klaar</p>' +
    '<h1>' + escapeHtml(view.title) + '</h1>' +
    (view.date ? '<p class="date">' + escapeHtml(view.date) + '</p>' : '') +
    (view.headline
      ? '<div class="headline' + (view.headline.celebrate ? ' celebrate' : '') + '"><strong>' +
        escapeHtml(view.headline.title) + '</strong>' +
        (view.headline.subline ? '<span>' + escapeHtml(view.headline.subline) + '</span>' : '') + '</div>'
      : '') +
    '<dl class="tiles">' +
    '<div class="tile"><dt>Duur</dt><dd>' + (view.durationMin !== null ? formatDuration(view.durationMin) : '-') + '</dd></div>' +
    '<div class="tile"><dt>Sets</dt><dd>' + formatInt(view.sets) + '</dd></div>' +
    '<div class="tile"><dt>Volume (kg)</dt><dd>' + (view.volumeKg ? formatInt(view.volumeKg) : '-') + '</dd></div>' +
    '</dl>';

  var facts = [];
  if (view.deltaVolumeKg !== null) {
    facts.push(
      '<p>Volume <span class="accent-2">' + formatSigned(view.deltaVolumeKg) + ' kg</span> ' +
      '<span class="muted">t.o.v. vorige keer van dit schema</span></p>',
    );
  }
  var streakParts = [];
  var c = view.consistency;
  if (c) {
    if (c.streakWeeks !== null) streakParts.push(plural(c.streakWeeks, 'week', 'weken') + ' op rij');
    if (c.avgPerWeek !== null) {
      streakParts.push(
        'gem. ' + formatDecimal(c.avgPerWeek) + '× per week (' +
        (c.windowWeeks === 1 ? 'laatste week' : 'laatste ' + c.windowWeeks + ' weken') + ')',
      );
    }
  } else if (view.streak !== null) {
    streakParts.push(view.streak + ' weken op rij getraind');
  }
  if (view.weekCount !== null) streakParts.push(view.weekCount + 'e training deze week');
  if (streakParts.length) facts.push('<p>' + streakParts.join(' <span class="muted">·</span> ') + '</p>');
  hero += (facts.length ? '<div class="facts">' + facts.join('') + '</div>' : '') + '</section>';

  var expires = formatInstantDate(o.expiresAt);
  var body =
    '<main>' +
    hero +
    highlightsHtml(view.highlights) +
    '<section aria-label="Oefeningen"><h2>Oefeningen</h2><div class="stack">' + exercisesHtml(view.exercises) + '</div></section>' +
    musclesHtml(view.muscles) +
    (view.truncated ? '<p class="note">Niet alles past op deze pagina; een deel van de oefeningen of sets is weggelaten.</p>' : '') +
    '<footer>Gemaakt met Tracker' + (expires ? ' · verloopt op ' + escapeHtml(expires) : '') + '</footer>' +
    '</main>';

  return documentHtml(view.title + ' · Tracker', head, body);
}

// ---------------------------------------------------------------------------
// Request glue (still pure: the hook passes in what it read from $app)

function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

/** TRACKER_PUBLIC_URL as a bare origin (scheme + host[:port]), else the default. */
function publicOrigin(value) {
  if (typeof value !== 'string') return DEFAULT_ORIGIN;
  var v = value.trim().replace(/\/+$/, '');
  return /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(v) ? v : DEFAULT_ORIGIN;
}

/** Decodes UTF-8 bytes (an array of numbers, as goja may hand over a JSON field). */
function utf8Decode(bytes) {
  var out = '';
  var i = 0;
  while (i < bytes.length) {
    var b = bytes[i++] & 0xff;
    var cp;
    if (b < 0x80) cp = b;
    else if (b >= 0xf0) cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    else if (b >= 0xe0) cp = ((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    else cp = ((b & 0x1f) << 6) | (bytes[i++] & 0x3f);
    if (cp > 0xffff) {
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

/** The stored payload as an object: accepts a JSON string, UTF-8 bytes or an object. */
function parsePayload(raw) {
  try {
    if (typeof raw === 'string') return JSON.parse(raw);
    if (Array.isArray(raw) && raw.every(function (b) { return typeof b === 'number'; })) {
      return JSON.parse(utf8Decode(raw));
    }
    if (isObject(raw)) return raw;
  } catch (_) {
    return null;
  }
  return null;
}

/**
 * The whole response for `GET /s/{token}`.
 * input: { token, record: { payload, expiresAt } | null, now (ms), origin }
 * returns { status: 200 | 404 | 410, headers, html }
 */
function respond(input) {
  var headers = {};
  Object.keys(HEADERS).forEach(function (k) { headers[k] = HEADERS[k]; });
  var notFound = { status: 404, headers: headers, html: renderNotFoundPage() };
  if (!input || !isValidToken(input.token) || !input.record) return notFound;
  var expiresMs = parseInstant(input.record.expiresAt);
  // Fail closed: an unreadable expiry counts as expired.
  if (expiresMs === null || expiresMs <= input.now) {
    return { status: 410, headers: headers, html: renderExpiredPage() };
  }
  var html = renderSharePage(parsePayload(input.record.payload), {
    origin: input.origin,
    token: input.token,
    expiresAt: input.record.expiresAt,
  });
  if (!html) return notFound;
  return { status: 200, headers: headers, html: html };
}

module.exports = {
  HEADERS: HEADERS,
  escapeHtml: escapeHtml,
  formatInt: formatInt,
  formatDecimal: formatDecimal,
  formatSigned: formatSigned,
  formatDuration: formatDuration,
  formatDateLong: formatDateLong,
  formatInstantDate: formatInstantDate,
  ogDescription: ogDescription,
  renderSharePage: renderSharePage,
  renderExpiredPage: renderExpiredPage,
  renderNotFoundPage: renderNotFoundPage,
  isValidToken: isValidToken,
  publicOrigin: publicOrigin,
  parsePayload: parsePayload,
  respond: respond,
};
