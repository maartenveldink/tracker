# Beveiliging en privacy: deellink (SHARE-R)

Review van de hele keten "Training delen via een deellink" (contract:
[`shared-workout-format.md`](shared-workout-format.md)): client (`src/lib/sharedWorkout.ts`,
`src/lib/shareLink.ts`, `WorkoutShareSheet`), opslag en regels (`server/pb_migrations/1764400000_add_shared_workouts.js`,
`server/pb_hooks/shareMaintenance.pb.js`, `lib/shareRules.js`) en de publieke pagina
(`server/pb_hooks/share.pb.js`, `lib/sharePage.js`). Datum: 2026-11-30, PocketBase 0.28.4.

## Oordeel

Veilig om te deployen, mits een mens na de deploy de **rate limits** aanzet (zie onder). Er is geen lek van
verboden velden en geen contractbreuk in het normale gebruik gevonden. Eén randgeval (payloadgrootte) is
in deze PR gerepareerd.

## End-to-end-controle (echte PocketBase 0.28.4, lokaal)

Gedraaid met `--dev=false`, `--migrationsDir`/`--hooksDir` naar `server/`, een bestaande database met alleen
de twee oude migraties en data, daarna met alle migraties. De payload kwam van de **echte client-bouwer**
(`buildSharedWorkoutPayload` met `summarizeWorkout`, `calculateStreak`, `statsForWeek`, `volumePerMuscleGroup`)
voor een workout met PR, verbeterd/gelijk/slechter/nieuw, superset-paar, unilateraal met verschillend
gewicht per zijde, bodyweight, notities en een oefeningnaam met `<script>` en `" & '`. De workout ging als
`workouts`-record in zoals `pushTable` dat doet (eerst `PATCH` → 404, dan `POST`).

| Controle | Uitkomst |
|---|---|
| Migratie op bestaande DB, twee keer herstart | collection + regels + 4 indexen aangemaakt, oude user/workout ongemoeid, herstarts zonder fouten, links blijven; geen hook-fouten in de log |
| Create met echte payload (eigenaar, eigen workout, 7 dagen) | 200; opgeslagen payload is identiek aan de verzonden (geen veld geweigerd of weggelaten) |
| Owner = andere gebruiker, anoniem | 400 (create-regel) |
| Workout van een ander / onbekende workout-id | 400, dezelfde melding (geen id-probe) |
| Token `short`, verloop 91 d / 30 min, `v: 2` | 400 met Nederlandse melding |
| 51e actieve link | 400 "Maximaal 50 actieve links." (client herkent hem) |
| Andere ingelogde gebruiker: list / view / delete | alleen eigen links / 404 / 404; update door eigenaar 403 |
| `GET /s/<token>` | 200, alle headers uit contract 4, `og:url` met `TRACKER_PUBLIC_URL` (niet de Host), inhoud klopt (sets, L/R-regel, superset-rondes, `20 reps`, vergelijkingsregels, verloopdatum), `<script>`/quotes geëscaped; `HEAD` 200 |
| Verboden data in de pagina | geen notities, workout/schema/dag/user-id, e-mail, gebruikersnaam, plan-/rustwaarden, tijdstippen |
| Intrekken (DELETE door eigenaar) | 204, daarna 404 |
| Verlopen (`expiresAt` in het verleden) | 410 "Deze link is verlopen." zonder payloadtekst; cron `shareCleanup` → daarna 404 |
| Gewone workout-update | link blijft 200 |
| Tombstone-push (`workoutTombstone` + `deleted: true`) | link 404; link van een andere gebruiker blijft 200; nieuwe link op de tombstone 400; herhaalde tombstone-push 200 |
| Account verwijderd | links van die gebruiker weg (`cascadeDelete` op `owner`) |
| `/s/` naast `--publicDir` | hook-route wint; `/s/` zonder token en `/settings` gaan naar de SPA |
| Request-log (`_logs`) | geen `/s/`-verzoeken (200/404/410) gelogd |

## Bevindingen

| # | Ernst | Bevinding | Status |
|---|---|---|---|
| 1 | Laag (functioneel) | **Payloadgrootte client ≠ server.** De client meet `JSON.stringify` (≤ 65 536 bytes), maar PocketBase slaat JSON op met Go-escaping (`<` `>` `&` → `<`, 6 bytes). Een payload van 63,5 KB met veel `<` in namen werd 87,5 KB en kreeg `validation_json_size_limit` (kale 400 en twee retries in plaats van "te groot"). | **Gerepareerd**: `payloadBytes` telt die tekens als 6 bytes (test in `sharedWorkout.test.ts`, eerst rood). |
| 2 | Middel (configuratie) | **Rate limits staan standaard uit** in PocketBase (ook `*:auth`, dus ook inloggen). De `/s/`-route kent geen eigen limiet. | Mens zet het op de beheerpagina, zie hieronder. |
| 3 | Middel (configuratie) | Achter de reverse proxy ziet PocketBase het IP van de proxy, tenzij `trustedProxy` is ingesteld: dan delen **alle bezoekers één limiet-emmer**. | Mens controleert/zet `Trusted proxy`, zie hieronder. |
| 4 | Laag | Een verzoek dat een **429** krijgt, wordt wél gelogd (`_logs`, met URL dus token; alleen superuser, standaard 5 dagen). Alleen bij hameren, meestal geraden tokens. | Bekend, geaccepteerd. |
| 5 | Laag | De server controleert alleen de **vorm** van het token; een gebruiker met een eigen account kan een zwak token kiezen (`aaaa…`). Dat raakt alleen zijn eigen link. Een token kiezen dat al van een ander is geeft `validation_not_unique`: dat zegt alleen "bestaat", net als `GET /s/` (200), dus geen extra lek; beide vallen onder de rate limit. 128 bits maakt raden onhaalbaar. | Geaccepteerd. |
| 6 | Laag (privacy) | **Zelfgekozen namen worden gedeeld**: schema-/dagnaam (titel, ook `og:title` in chat-previews) en namen van eigen oefeningen. Wie "Training met Jan" noemt, deelt dat. De tekst in het deelvenster zegt "zonder notities of persoonlijke gegevens". Ook datum (zonder tijd), streak en "Nde training deze week" zijn zichtbaar (bewust, contract). | Voorstel follow-up: toon de titel in het deelvenster vóór het maken. |
| 7 | Info | 404 vs 410 lekt alleen dat een (al bekend) token ooit bestond; geen listing-route, geen publieke REST-regel; lookup via unieke index (timingverschil verwaarloosbaar over het net). | In orde. |
| 8 | Info | Escaping: alle payloadtekst door `escapeHtml` (ook `<title>` en meta-`content`); getallen alleen via `int`/`dec`/`format*`; `style` alleen met een berekend percentage; `og:url` alleen met een gevalideerd token en een strikt gecontroleerde `TRACKER_PUBLIC_URL` (geen Host-header, geen open redirect). Bidi-/onzichtbare tekens worden gestript. | In orde. |
| 9 | Info | Cascade verwijdert alleen links met `workoutId` én `owner` van het record, alleen bij `deleted === true`, vangt fouten af (workout-write faalt nooit); de cron ruimt verlopen links (> 1 dag) en wezen op. Geen ander pad schrijft workout-tombstones (DB v22 raakt alleen al verwijderde rijen; import zet `deleted: false`). | In orde. |
| 10 | Info | Superusers slaan de create-checks over (beheer-UI), net als bij `signup.pb.js`. | Bewust. |

## Aanbevolen rate limit (mens, op de beheerpagina)

De app zet dit niet zelf. Na de deploy in `/_/` → Settings → **Rate limits**: aanzetten (de vier
standaardregels van PocketBase laten staan: `*:auth`, `*:create`, `/api/batch`, `/api/`) en een regel
toevoegen:

| Label | Max requests | Interval | Audience |
|---|---|---|---|
| `/s/` | 20 | 60 s | Guest (`@guest`) |

Lokaal gecontroleerd: na 20 verzoeken binnen een minuut geeft `/s/` 429. Zet daarnaast onder Settings →
**Trusted proxy** de header die de reverse proxy van de server zelf zet (meestal `X-Forwarded-For` of
`X-Real-IP`; alleen een header die de proxy altijd overschrijft, anders kan een bezoeker zijn IP vervalsen),
en controleer in de logs dat `userIP` het IP van de bezoeker is. Zonder dit deelt iedereen één emmer van 20
per minuut.

## Bekende beperkingen en follow-ups (niet gebouwd)

- Titel/namen tonen in het deelvenster vóór het maken (bevinding 6).
- `frame-ancestors 'none'` aan de CSP toevoegen (nu dekt PocketBase's `X-Frame-Options: SAMEORIGIN` het af);
  vergt een contractwijziging (sectie 4).
- 429-antwoorden zijn PocketBase-JSON, niet de nette HTML-pagina.
- Geen back-up; een verwijderd account neemt zijn links mee (bedoeld).
