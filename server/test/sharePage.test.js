// Pure render logic of the public share page (`GET /s/{token}`, SHARE-S2).
// Contract: docs/shared-workout-format.md (sections 2 and 4).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadHookLib } from './loadHookLib.js';

const page = loadHookLib('sharePage.js');

const fixture = name => JSON.parse(readFileSync(new URL(`../../docs/${name}`, import.meta.url), 'utf8'));
const full = () => fixture('shared-workout.example.json');
const minimal = () => fixture('shared-workout.minimal.json');

const ORIGIN = 'https://tracker.app.maartenveldink.nl';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const EXPIRES = '2026-12-04 10:00:00.000Z';
const opts = { origin: ORIGIN, token: TOKEN, expiresAt: EXPIRES };

/** Text content without tags, whitespace collapsed (good enough for assertions). */
function text(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function meta(html, key) {
  const re = new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`);
  const m = html.match(re);
  return m ? m[1] : null;
}

describe('renderSharePage: full payload', () => {
  const html = page.renderSharePage(full(), opts);
  const t = text(html);

  it('is one standalone document without scripts or external resources', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="nl">');
    expect(html).toContain('<meta name="viewport"');
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link /i);
    expect(html).not.toMatch(/@import|@font-face|url\(/i);
    // Only the og:image/twitter:image point at a URL; no <img>, no <a href>.
    expect(html).not.toMatch(/<img|<a /i);
    expect(html).toContain('max-width: 560px');
  });

  it('shows the hero: eyebrow, title, Dutch long date and the headline', () => {
    expect(t).toContain('Training klaar');
    expect(html).toContain('<h1>Beentraining - Dag A</h1>');
    expect(t).toContain('vrijdag 27 november 2026');
    expect(t).toContain('Je bent vooruitgegaan');
    expect(t).toContain('1 persoonlijk record · 2 van 4 oefeningen beter dan vorige keer');
    expect(html).toContain('class="headline celebrate"');
  });

  it('shows the tiles and the optional delta, consistency and week count', () => {
    expect(t).toContain('Duur 1:02 uur');
    expect(t).toContain('Sets 16');
    expect(t).toContain('Volume (kg) 10.475');
    expect(t).toContain('Volume +450 kg t.o.v. vorige keer van dit schema');
    expect(t).toContain('6 weken op rij · gem. 3,2× per week (laatste 8 weken) · 2e training deze week');
    expect(t).not.toContain('getraind');
  });

  it('shows the highlights: PR with the record difference, progress with the subline', () => {
    expect(t).toContain('Hoogtepunten');
    expect(t).toContain('Squat Persoonlijk record! Geschat 1RM 101,3 kg (+4,3 kg op je vorige record)');
    expect(t).toContain('Gem. 1RM +5,6 kg · +3 herhalingen · +175 kg volume t.o.v. vorige keer');
    expect(t).toContain('Bulgarian split squat Vooruitgang Gem. 1RM +1,3 kg · +1 herhaling · +20 kg volume');
    // Squat is in both lists but shows up once as a highlight.
    expect(html.match(/class="highlight"/g)).toHaveLength(2);
  });

  it('shows each exercise with its sets and the comparison from status', () => {
    expect(t).toContain('Set 1 80 kg × 8');
    expect(t).toContain('Set 3 82,5 kg × 6');
    expect(t).toContain('Gem. 1RM 100,6 kg, hoger dan vorige keer (+5,6 kg)');
    expect(t).toContain('Leg press');
    expect(t).toContain('Nog geen vorige sessie om mee te vergelijken.');
    expect(t).toContain('Gem. 1RM 55,1 kg, gelijk aan vorige keer');
    expect(t).toContain('Gem. 1RM 88 kg, lager dan vorige keer (−1,1 kg)');
    // PR badge on the Squat card.
    expect(html).toMatch(/<h3>Squat <span class="badge">PR<\/span><\/h3>/);
  });

  it('shows a superset as one block with rounds', () => {
    const blocks = html.match(/class="card superset"/g);
    expect(blocks).toHaveLength(1);
    expect(t).toContain('Superset A');
    expect(t).toContain('Ronde Leg curl Calf raise');
    expect(t).toContain('Ronde 1 40 kg × 12 60 kg × 15');
    expect(t).toContain('Ronde 3 40 kg × 10 60 kg × 12');
  });

  it('shows a unilateral exercise with L/R on one line per set', () => {
    expect(t).toContain('Set 1 20 kg · L 10 · R 10');
    expect(t).toContain('Set 2 20 kg · L 9 · R 9');
  });

  it('shows muscle-group volume as bars, sorted by volume', () => {
    expect(t).toContain('Volume per spiergroep');
    const q = t.indexOf('Quadriceps 6.595 kg');
    const k = t.indexOf('Kuiten 2.520 kg');
    const h = t.indexOf('Hamstrings 1.360 kg');
    expect(q).toBeGreaterThan(-1);
    expect(k).toBeGreaterThan(q);
    expect(h).toBeGreaterThan(k);
    expect(html).toContain('style="width: 100%"');
    expect(html).toContain('style="width: 21%"');
  });

  it('ends with a quiet footer with the expiry date and no links', () => {
    expect(t).toMatch(/Gemaakt met Tracker · verloopt op vrijdag 4 december 2026$/);
  });

  it('has the Open Graph and Twitter tags from the contract', () => {
    expect(html).toContain('<title>Beentraining - Dag A · Tracker</title>');
    expect(meta(html, 'og:type')).toBe('website');
    expect(meta(html, 'og:site_name')).toBe('Tracker');
    expect(meta(html, 'og:locale')).toBe('nl_NL');
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/s/${TOKEN}`);
    expect(meta(html, 'og:title')).toBe('Beentraining - Dag A');
    expect(meta(html, 'og:description')).toBe('5 oefeningen · 10.475 kg · 62 min · 1 persoonlijk record');
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/pwa-512x512.png`);
    expect(meta(html, 'og:image:width')).toBe('512');
    expect(meta(html, 'og:image:height')).toBe('512');
    expect(meta(html, 'og:image:alt')).toBe('Tracker');
    expect(meta(html, 'twitter:card')).toBe('summary');
    expect(meta(html, 'twitter:title')).toBe('Beentraining - Dag A');
    expect(meta(html, 'twitter:description')).toBe(meta(html, 'og:description'));
    expect(meta(html, 'twitter:image')).toBe(`${ORIGIN}/pwa-512x512.png`);
    expect(meta(html, 'theme-color')).toBe('#0a0e1a');
  });

  it('mentions the token only in og:url', () => {
    expect(html.split(TOKEN)).toHaveLength(2);
  });
});

describe('renderSharePage: minimal and incomplete payloads', () => {
  it('renders the minimal fixture without optional sections', () => {
    const html = page.renderSharePage(minimal(), opts);
    const t = text(html);
    expect(t).toContain('Vrije training');
    expect(t).toContain('zondag 29 november 2026');
    expect(t).toContain('Training voltooid');
    expect(html).toContain('class="headline"');
    expect(t).toContain('Duur 18 min');
    expect(t).toContain('Sets 2');
    expect(t).toContain('Volume (kg) -');
    expect(t).toContain('Set 1 20 reps');
    expect(t).not.toContain('0 kg');
    expect(t).not.toContain('Hoogtepunten');
    expect(t).not.toContain('Volume per spiergroep');
    expect(t).not.toContain('weken op rij');
    expect(t).not.toContain('t.o.v. vorige keer van dit schema');
    expect(t).not.toContain('Superset');
    expect(meta(html, 'og:description')).toBe('1 oefening · 2 sets · 18 min');
  });

  it('survives missing and malformed optional fields', () => {
    const p = full();
    delete p.headline;
    delete p.totals;
    delete p.durationMin;
    p.date = 'gisteren';
    p.highlights = 'nope';
    p.delta = { volumeKg: 'veel' };
    p.streak = Infinity;
    p.consistency = { streakWeeks: -1, avgPerWeek: 'veel', windowWeeks: 99 };
    p.weekCount = -3;
    p.muscleVolume = [{ name: 'Rug' }, null, 7, { name: 'Borst', volumeKg: 300 }];
    p.exercises[0].sets = [null, { n: 'x' }, { n: 1, weight: 80, reps: 8 }];
    p.exercises[1].status = 'banana';
    p.exercises.push(null, 42, { name: '' }, { sets: [] });
    const html = page.renderSharePage(p, opts);
    expect(html).not.toBeNull();
    const t = text(html);
    expect(t).not.toMatch(/undefined|NaN|null|Infinity|\[object/);
    expect(t).toContain('Beentraining - Dag A');
    expect(t).toContain('Training klaar');
    expect(t).toContain('Set 1 80 kg × 8');
    expect(t).toContain('Borst 300 kg');
    expect(t).not.toContain('Rug');
    expect(t).not.toContain('weken op rij');
    expect(t).not.toContain('per week');
    expect(t).not.toContain('training deze week');
    // Sets come from the exercises when the totals are missing; volume tile falls back to "-".
    expect(t).toContain('Sets');
    expect(html.match(/class="card exercise"/g)?.length).toBe(3);
    expect(meta(html, 'og:description')).toBe('5 oefeningen · 14 sets');
  });

  it('returns null (404 page) without a title, without exercises or with another version', () => {
    for (const mutate of [
      p => delete p.title,
      p => (p.title = '   '),
      p => (p.title = 12),
      p => delete p.exercises,
      p => (p.exercises = []),
      p => (p.exercises = [{ name: '' }]),
      p => (p.v = 2),
      p => delete p.v,
    ]) {
      const p = minimal();
      mutate(p);
      expect(page.renderSharePage(p, opts)).toBeNull();
    }
    expect(page.renderSharePage(null, opts)).toBeNull();
    expect(page.renderSharePage('{}', opts)).toBeNull();
    expect(page.renderSharePage([], opts)).toBeNull();
  });

  it('notes a truncated payload', () => {
    const p = minimal();
    p.truncated = true;
    expect(text(page.renderSharePage(p, opts))).toContain('Niet alles past op deze pagina');
  });
});

describe('consistency (all schemas) and legacy links', () => {
  const render = mutate => {
    const p = full();
    mutate(p);
    return text(page.renderSharePage(p, opts));
  };

  it('still renders an old link with only the legacy streak', () => {
    const t = render(p => {
      delete p.consistency;
      p.streak = 6;
    });
    expect(t).toContain('6 weken op rij getraind · 2e training deze week');
    expect(t).not.toContain('per week');
  });

  it('prefers consistency over a legacy streak', () => {
    const t = render(p => {
      p.streak = 9;
    });
    expect(t).toContain('6 weken op rij · gem. 3,2× per week');
    expect(t).not.toContain('9 weken');
  });

  it('uses singular forms and drops a zero streak', () => {
    expect(render(p => { p.consistency = { streakWeeks: 1, avgPerWeek: 2, windowWeeks: 1 }; }))
      .toContain('1 week op rij · gem. 2× per week (laatste week)');
    const t = render(p => { p.consistency = { streakWeeks: 0, avgPerWeek: 0.5, windowWeeks: 8 }; });
    expect(t).toContain('gem. 0,5× per week (laatste 8 weken)');
    expect(t).not.toContain('op rij');
  });

  it('shows the streak without an average when the average is out of range', () => {
    const t = render(p => { p.consistency = { streakWeeks: 4, avgPerWeek: 1e9, windowWeeks: 8 }; });
    expect(t).toContain('4 weken op rij');
    expect(t).not.toContain('per week');
    expect(t).not.toMatch(/e\+|Infinity|NaN/);
  });

  it('ignores unknown keys inside consistency', () => {
    const html = page.renderSharePage({ ...full(), consistency: { streakWeeks: 3, avgPerWeek: 2, windowWeeks: 8, schema: '<b>Push</b>' } }, opts);
    expect(html).not.toContain('Push');
  });
});

describe('XSS: all user data is escaped', () => {
  const evil = `<script>alert("x")</script>'&amp;</style><img src=x onerror=alert(1)>`;
  const escaped = '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39;&amp;amp;&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;';

  function evilPayload() {
    const p = full();
    p.title = evil;
    p.headline.title = evil;
    p.headline.subline = evil;
    p.exercises[0].name = evil;
    p.exercises[2].name = evil; // superset member: goes into a <th>
    p.exercises[2].superset = '"><script>';
    p.highlights.prs[0].exercise = evil;
    p.highlights.improved[1].exercise = evil;
    p.muscleVolume[0].name = evil;
    p.date = '2026-11-27"><script>';
    return p;
  }

  const html = page.renderSharePage(evilPayload(), opts);

  it('never lets a tag or an attribute break out', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    // Exactly one <style> element, closed exactly once.
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html.indexOf('</style>')).toBeLessThan(html.indexOf('<body>'));
  });

  it('escapes text content and attribute values', () => {
    expect(html).toContain(`<h1>${escaped}</h1>`);
    expect(html).toContain(`<title>${escaped} · Tracker</title>`);
    expect(html).toContain(`<meta property="og:title" content="${escaped}">`);
    expect(html).toContain(`<meta name="twitter:title" content="${escaped}">`);
    // Exercise names, the superset header and the muscle bars.
    expect(html.split(escaped).length - 1).toBeGreaterThanOrEqual(8);
  });

  it('ignores an invalid superset label and an invalid date', () => {
    const t = text(html);
    expect(t).not.toContain('Superset');
    expect(t).not.toContain('2026-11-27');
  });

  it('escapes every special character in escapeHtml', () => {
    expect(page.escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('strips control characters', () => {
    const p = minimal();
    p.title = 'Push\u0000day\u001f\u007f';
    expect(page.renderSharePage(p, opts)).toContain('<h1>Pushday</h1>');
  });

  it('only uses a safe origin from the environment', () => {
    expect(page.publicOrigin('')).toBe(ORIGIN);
    expect(page.publicOrigin(undefined)).toBe(ORIGIN);
    expect(page.publicOrigin('https://example.org/')).toBe('https://example.org');
    expect(page.publicOrigin('http://localhost:8090')).toBe('http://localhost:8090');
    expect(page.publicOrigin('javascript:alert(1)')).toBe(ORIGIN);
    expect(page.publicOrigin('https://x.org/"><script>')).toBe(ORIGIN);
  });
});

describe('forbidden and unknown fields never appear', () => {
  it('ignores everything outside the whitelist, at every level', () => {
    const p = full();
    const leak = 'LEAKED';
    Object.assign(p, {
      email: `${leak}-mail@example.com`,
      userId: `${leak}-user`,
      owner: `${leak}-owner`,
      workoutId: `${leak}-workout`,
      notes: `${leak}-notes`,
      bodyWeight: 81.3,
      startedAt: `${leak}-started`,
      extra: { deep: leak },
    });
    p.headline.extra = leak;
    p.totals.email = leak;
    Object.assign(p.exercises[0], {
      notes: `${leak}-exercise-notes`,
      exerciseId: `${leak}-ex`,
      supersetGroup: `${leak}-group`,
      plannedReps: 12345,
      restSeconds: 9876,
    });
    p.exercises[0].sets[0].notes = leak;
    p.exercises[0].sets[0].plannedReps = 12345;
    p.highlights.prs[0].userId = leak;
    p.muscleVolume[0].id = leak;
    const html = page.renderSharePage(p, opts);
    expect(html).not.toContain(leak);
    expect(html).not.toContain('example.com');
    expect(html).not.toContain('81,3');
    expect(html).not.toContain('12345');
    expect(html).not.toContain('12.345');
    expect(html).not.toContain('9876');
    expect(html).not.toContain('9.876');
  });
});

describe('expired and not-found pages', () => {
  it('renders a short expired page that reveals nothing', () => {
    const html = page.renderExpiredPage();
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(text(html)).toContain('Deze link is verlopen.');
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).not.toMatch(/og:|<script|<a /);
  });

  it('renders a short not-found page', () => {
    const html = page.renderNotFoundPage();
    expect(text(html)).toContain('Deze link bestaat niet (meer).');
    expect(html).not.toMatch(/og:|<script|<a /);
  });
});

describe('respond: status, headers and expiry', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const record = { payload: JSON.stringify(full()), expiresAt: '2026-12-04 10:00:00.000Z' };

  it('uses the contract headers on every response', () => {
    const expected = {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
    };
    for (const r of [
      page.respond({ token: TOKEN, record, now, origin: ORIGIN }),
      page.respond({ token: TOKEN, record: null, now, origin: ORIGIN }),
      page.respond({ token: TOKEN, record: { ...record, expiresAt: '2026-11-01 00:00:00.000Z' }, now, origin: ORIGIN }),
    ]) {
      expect(r.headers).toEqual(expected);
    }
  });

  it('200 for a known, valid token', () => {
    const r = page.respond({ token: TOKEN, record, now, origin: ORIGIN });
    expect(r.status).toBe(200);
    expect(r.html).toContain('<h1>Beentraining - Dag A</h1>');
    expect(r.html).toContain('verloopt op vrijdag 4 december 2026');
  });

  it('accepts the payload as a JSON string, an object or UTF-8 bytes', () => {
    const p = minimal();
    p.title = 'Rugtraining – één';
    const bytes = Array.from(new TextEncoder().encode(JSON.stringify(p)));
    for (const payload of [JSON.stringify(p), p, bytes]) {
      const r = page.respond({ token: TOKEN, record: { payload, expiresAt: record.expiresAt }, now, origin: ORIGIN });
      expect(r.status).toBe(200);
      expect(r.html).toContain('<h1>Rugtraining – één</h1>');
    }
  });

  it('404 for an unknown token, a missing record or an unrenderable payload', () => {
    expect(page.respond({ token: TOKEN, record: null, now, origin: ORIGIN }).status).toBe(404);
    const bad = page.respond({ token: TOKEN, record: { payload: '{"v":2}', expiresAt: record.expiresAt }, now, origin: ORIGIN });
    expect(bad.status).toBe(404);
    expect(bad.html).toContain('Deze link bestaat niet (meer).');
    expect(page.respond({ token: TOKEN, record: { payload: 'not json', expiresAt: record.expiresAt }, now, origin: ORIGIN }).status).toBe(404);
  });

  it('404 for a malformed token even when a record is passed', () => {
    for (const token of ['short', '', undefined, `${'a'.repeat(21)}`, 'a'.repeat(65), `${'a'.repeat(21)}/`, `${'a'.repeat(22)}<`]) {
      expect(page.respond({ token, record, now, origin: ORIGIN }).status).toBe(404);
    }
  });

  it('410 once expiresAt <= now (also for an unreadable expiresAt), without any payload data', () => {
    for (const expiresAt of ['2026-11-30 12:00:00.000Z', '2026-11-01 00:00:00.000Z', '', 'ooit']) {
      const r = page.respond({ token: TOKEN, record: { ...record, expiresAt }, now, origin: ORIGIN });
      expect(r.status).toBe(410);
      expect(r.html).toContain('Deze link is verlopen.');
      expect(r.html).not.toContain('Beentraining');
      expect(r.html).not.toContain(TOKEN);
    }
  });

  it('isValidToken follows the contract pattern', () => {
    expect(page.isValidToken(TOKEN)).toBe(true);
    expect(page.isValidToken('a-b_c'.padEnd(64, 'x'))).toBe(true);
    expect(page.isValidToken('a'.repeat(21))).toBe(false);
    expect(page.isValidToken('a'.repeat(65))).toBe(false);
    expect(page.isValidToken('a'.repeat(21) + '=')).toBe(false);
    expect(page.isValidToken(12)).toBe(false);
  });
});

describe('Dutch number, duration and date formatting', () => {
  it('formats integers with a thousands dot', () => {
    expect(page.formatInt(12450)).toBe('12.450');
    expect(page.formatInt(999)).toBe('999');
    expect(page.formatInt(1234567)).toBe('1.234.567');
    expect(page.formatInt(0)).toBe('0');
    expect(page.formatInt(-1500)).toBe('−1.500');
  });

  it('formats kg with at most one decimal and a comma', () => {
    expect(page.formatDecimal(82.5)).toBe('82,5');
    expect(page.formatDecimal(80)).toBe('80');
    expect(page.formatDecimal(100.64)).toBe('100,6');
    expect(page.formatDecimal(1000.5)).toBe('1.000,5');
    expect(page.formatDecimal(0.04)).toBe('0');
  });

  it('formats signed differences', () => {
    expect(page.formatSigned(5.6)).toBe('+5,6');
    expect(page.formatSigned(-1.1)).toBe('−1,1');
    expect(page.formatSigned(0)).toBe('±0');
    expect(page.formatSigned(1250)).toBe('+1.250');
  });

  it('formats durations', () => {
    expect(page.formatDuration(0)).toBe('0 min');
    expect(page.formatDuration(45)).toBe('45 min');
    expect(page.formatDuration(60)).toBe('1:00 uur');
    expect(page.formatDuration(65)).toBe('1:05 uur');
    expect(page.formatDuration(1440)).toBe('24:00 uur');
  });

  it('formats a YYYY-MM-DD date in long Dutch form, rejecting impossible dates', () => {
    expect(page.formatDateLong('2026-11-27')).toBe('vrijdag 27 november 2026');
    expect(page.formatDateLong('2024-02-29')).toBe('donderdag 29 februari 2024');
    expect(page.formatDateLong('2026-02-30')).toBeNull();
    expect(page.formatDateLong('27-11-2026')).toBeNull();
  });

  it('shows the expiry date in Amsterdam time (CET/CEST)', () => {
    // 23:30 UTC in winter is already the next day in Amsterdam (UTC+1).
    expect(page.formatInstantDate('2026-12-03 23:30:00.000Z')).toBe('vrijdag 4 december 2026');
    // 22:30 UTC in summer is already the next day (UTC+2).
    expect(page.formatInstantDate('2026-07-03 22:30:00.000Z')).toBe('zaterdag 4 juli 2026');
    expect(page.formatInstantDate('2026-07-03 21:30:00.000Z')).toBe('vrijdag 3 juli 2026');
    expect(page.formatInstantDate('nonsense')).toBeNull();
  });

  it('builds the og:description with singular/plural forms', () => {
    expect(page.ogDescription(full())).toBe('5 oefeningen · 10.475 kg · 62 min · 1 persoonlijk record');
    const p = full();
    p.highlights.prs.push({ exercise: 'Leg press', oneRMKg: 180, deltaKg: 2 });
    expect(page.ogDescription(p)).toBe('5 oefeningen · 10.475 kg · 62 min · 2 persoonlijke records');
    expect(page.ogDescription(minimal())).toBe('1 oefening · 2 sets · 18 min');
    const one = minimal();
    one.totals.sets = 1;
    one.durationMin = 0;
    expect(page.ogDescription(one)).toBe('1 oefening · 1 set');
    expect(page.ogDescription(full()).length).toBeLessThanOrEqual(200);
  });
});

describe('review hardening', () => {
  const evil = `<script>alert("x")</script>'&</style>`;
  const escaped = '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39;&amp;&lt;/style&gt;';

  it('escapes hostile names in the superset table (th and member headings)', () => {
    const p = full();
    p.exercises[2].name = evil;
    p.exercises[3].name = `${evil}2`;
    const html = page.renderSharePage(p, opts);
    expect(html).toContain('class="card superset"');
    expect(html).toContain(`<th scope="col">${escaped}</th>`);
    expect(html).toContain(`<th scope="col">${escaped}2</th>`);
    expect(html).toContain(`<h3>${escaped}</h3>`);
    expect(html).not.toMatch(/<script/i);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
  });

  it('only accepts the four real statuses, not prototype keys', () => {
    for (const status of ['constructor', '__proto__', 'toString', 'hasOwnProperty', ['new'], 1]) {
      const p = minimal();
      p.exercises[0].status = status;
      const html = page.renderSharePage(p, opts);
      expect(html).not.toContain('class="cmp');
      expect(html).not.toContain('vorige');
    }
  });

  it('ignores __proto__ keys and non-string superset labels', () => {
    const p = JSON.parse(
      '{"__proto__":{"title":"PROTO"},"v":1,"title":"Echt","date":"2026-11-29","exercises":[' +
        '{"name":"A1","superset":["A"],"status":"new","sets":[{"n":1,"weight":10,"reps":5}]},' +
        '{"name":"A2","superset":["A"],"status":"new","sets":[{"n":1,"weight":10,"reps":5}]}]}',
    );
    const html = page.renderSharePage(p, opts);
    expect(html).toContain('<h1>Echt</h1>');
    expect(html).not.toContain('PROTO');
    expect(html).not.toContain('Superset');
  });

  it('drops out-of-range numbers instead of printing them', () => {
    const p = full();
    p.exercises[0].avg1RMKg = 1e300;
    p.exercises[0].avg1RMDeltaKg = 1e300;
    p.highlights.prs[0].oneRMKg = 1e300;
    p.highlights.improved[0].deltaKg = -2;
    p.highlights.improved[0].volumeDeltaKg = 1e300;
    p.muscleVolume[0].volumeKg = 1e300;
    p.exercises[1].sets[0].weight = 0.04;
    const t = text(page.renderSharePage(p, opts));
    expect(t).not.toMatch(/e\+|1\.e/);
    expect(t).not.toContain('Quadriceps');
    expect(t).toContain('Hoger dan vorige keer');
    expect(t).toContain('Squat Persoonlijk record! +3 herhalingen t.o.v. vorige keer');
    expect(t).toContain('Set 1 10 reps');
  });

  it('strips bidi/zero-width characters and never splits a surrogate pair', () => {
    const p = minimal();
    p.title = 'Push‮day​⁦x';
    expect(page.renderSharePage(p, opts)).toContain('<h1>Pushdayx</h1>');
    p.title = 'a'.repeat(78) + '😀😀';
    const h1 = page.renderSharePage(p, opts).match(/<h1>(.*)<\/h1>/)[1];
    expect(h1).toBe('a'.repeat(78) + '…');
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(h1)).toBe(false);
  });
});
