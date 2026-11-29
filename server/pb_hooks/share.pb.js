/// <reference path="../pb_data/types.d.ts" />

// Public share page of a finished workout: GET /s/{token} (SHARE-S2).
// Contract: docs/shared-workout-format.md, section 4. No auth and no REST rules: the
// record is read with $app by its unguessable token (128 bits), never listed.
// 200 = the summary page, 404 = unknown/invalid token or unreadable payload,
// 410 = expired (expiresAt <= now; the daily cleanup removes it a day later).
// All rendering lives in lib/sharePage.js (pure, tested in server/test/).
// Handlers run in their own JSVM scope, so the lib is required inside the handler.
// skipSuccessActivityLog keeps the token out of PocketBase's request log (_logs): the
// handler never returns an error (everything is caught), so 200/404/410 all count as
// "success" there.
routerAdd("GET", "/s/{token}", (e) => {
  let res = null;
  try {
    const page = require(`${__hooks}/lib/sharePage.js`);
    const token = e.request.pathValue("token");

    let record = null;
    if (page.isValidToken(token)) {
      try {
        const r = $app.findFirstRecordByData("shared_workouts", "token", token);
        // A JSON field comes back as raw bytes; toString() is the JSVM helper for that.
        record = { payload: toString(r.get("payload")), expiresAt: r.getString("expiresAt") };
      } catch (_) {
        // Not found (or the collection is missing): same 404 as a malformed token.
        record = null;
      }
    }

    res = page.respond({
      token: token,
      record: record,
      now: Date.now(),
      origin: page.publicOrigin($os.getenv("TRACKER_PUBLIC_URL")),
    });
  } catch (_) {
    // Never return an error: PocketBase would log it (URL with token) and answer 500.
    res = null;
  }

  // Self-contained fallback, also when the lib itself failed to load.
  if (!res) {
    res = {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
      },
      html: '<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>Tracker</title><p>Deze link bestaat niet (meer).</p></html>',
    };
  }

  const header = e.response.header();
  for (const name of Object.keys(res.headers)) {
    header.set(name, res.headers[name]);
  }
  return e.html(res.status, res.html);
}, $apis.skipSuccessActivityLog());
