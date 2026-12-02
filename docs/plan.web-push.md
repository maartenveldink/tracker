# Trainingsherinnering via Web Push (TODO 4b)

Bouwt voort op 4a (lokale herinnering, `src/features/training/lib/reminders.ts`). Doel: een echte
melding als de app dicht is, zonder trainingsgegevens in het bericht.

## Haalbaarheid (onderzocht op PocketBase 0.28.4, 30 nov 2026)

Web Push vraagt twee cryptografische stappen:

1. **VAPID-JWT** (RFC 8292): ES256-handtekening (ECDSA P-256 + SHA-256). Altijd nodig.
2. **Payload-versleuteling** (RFC 8291, aes128gcm: ECDH + HKDF + AES-GCM). Alleen nodig als het bericht data meedraagt.

Wat de JSVM (goja) biedt, lokaal gecontroleerd met de echte 0.28.4-binary:

| Vraag | Uitkomst |
|---|---|
| `$security` | `md5, sha256, sha512, hs256, hs512, equal, random*, parseJWT, createJWT (HMAC), encrypt/decrypt`: geen ECDSA/ECDH. |
| WebCrypto / `TextEncoder` / `btoa` / `Intl` | Afwezig. |
| `BigInt` (incl. `3n`-literals, `**`, `>>`) | **Werkt.** |
| ES256 in pure JS (BigInt, RFC 6979) | Sleutelcontrole ~20 ms, handtekening ~37 ms per push. Node (`crypto.verify`) accepteert de in goja gemaakte JWT. |
| `$http.send` met lege body + eigen headers | Werkt; `statusCode` (201/410) is leesbaar. |
| Tijdzones (`toLocaleString({ timeZone })`) | **Genegeerd**: de JSVM kent alleen UTC (de container) en de lokale tijd van het proces. |

## Opties

- **(a) Push zonder payload ("tickle"), alles in de JSVM.** Alleen stap 1 nodig: ~300 regels pure JS
  (SHA-256, HMAC, P-256, RFC 6979), getest tegen `node:crypto` en de RFC 6979-testvector. De service worker
  toont een vaste tekst. Past in de bestaande container, geen nieuwe dependency, geen deploy-wijziging.
- **(b) Met versleutelde payload in de JSVM.** Extra ECDH + HKDF + AES-128-GCM in pure JS (AES/GHASH met
  de hand). Meer code en risico, en geen voordeel: de payload mag toch alleen generiek zijn.
- **(c) Sidecar of Go-extensie** (bijv. Node + `web-push` naast PocketBase, of een eigen PocketBase-build
  met een Go-pushlib). Robuust, maar verandert Dockerfile/entrypoint, procesbeheer en de image-grootte; een
  keuze voor de eigenaar, en niet nodig.

## Keuze: (a)

- Privacy op zijn strakst: er reist niets mee; de tekst bouwt de service worker zelf uit de lokale gegevens (TODO 10, zie onder).
- Tijdzone: het apparaat stuurt bij elke app-start een tabel met zijn UTC-offsets voor het komende jaar
  mee (`[[vanafMs, minutenVoorUtc], ...]`, `src/lib/pushReminder.ts`). Zo klopt zomer-/wintertijd ook als de
  app een tijd niet geopend wordt.
- De regel (`server/pb_hooks/lib/reminderRules.js`, Node-tests) spiegelt `shouldRemind`: dag gekozen, tijd
  voorbij, vandaag geen afgeronde training (gesynchroniseerde `workouts`), nog niet gepusht vandaag (per
  apparaat). De instellingen komen uit de gesynchroniseerde `settings`-rij; alleen de subscription is per apparaat.
- Cron elke minuut, één poging per apparaat per dag (de dag wordt vóór het versturen opgeslagen, dus overlappende runs sturen nooit dubbel); 404/410 ruimt de subscription op.
- Geen dubbele herinnering: met push aan toont de app alleen de kaart (geen tweede lokale melding), en bij aanzetten na de kaart van vandaag (`remindedToday`) komt er die dag geen push meer. De lokale vlag wordt bij elke controle verzoend met de echte subscription, toestemming en serversleutel.
- Zonder (geldige) `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` staat alles uit: `config` geeft `publicKey: null`,
  `subscribe` 503, de cron doet niets, de schakelaar zegt "niet beschikbaar op deze server".
- Service worker: `workbox.importScripts: ['push-sw.js']` (geen overstap naar injectManifest), zodat
  precache en de navigate-denylist (`/api/`, `/_/`, `/s/`) ongewijzigd blijven.
- SSRF: de server post alleen via https naar bekende pushdiensten (`fcm.googleapis.com`, Mozilla, Apple, Windows).

## Risico's en grenzen

- **Niet end-to-end getest met een echte browser/pushdienst** (kan hier niet): wel lokaal tegen een
  echo-server (headers, lege body, 201/410-afhandeling, cascade, uit-zonder-sleutels). Een mens test na de deploy
  (stappen in `server/README.md`, "Push reminder").
- Payload-loze push: Chrome/Firefox/Edge ondersteunen het; Safari (iOS 16.4+, alleen als beginscherm-app) zou het
  moeten doen, maar is het minst zeker. Mislukt het daar, dan blijft de lokale herinnering van 4a werken.
- Een transiente fout (5xx/429) betekent geen herinnering die dag (bewust: nooit hameren).
- Na een sleutelwissel weigeren pushdiensten oude subscriptions (401/403) tot het apparaat de app opent; die rijen blijven staan (log één regel per dag).
- Nauwkeurigheid: tot ~1 minuut na de ingestelde tijd, plus de vertraging van de pushdienst (TTL 4 uur).
- Sync-vertraging: een training die nog niet gesynchroniseerd is, telt voor de server nog niet.
- De ES256-implementatie is niet constant-time; het risico is klein (server-side, één ondertekening per
  push, geen aanvaller die de timing nauwkeurig meet), maar hergebruik hem niet voor iets gevoeligers.

## Meldingstekst uit lokale gegevens (TODO 10)

De push blijft zonder inhoud. De service worker bepaalt zelf wat er due is en bouwt de tekst uit de
lokale IndexedDB; nergens gaan cijfers via de pushdienst.

- **Bundel:** `src/sw/pushSw.ts` wordt bij `npm run build` met esbuild (al aanwezig via Vite, nu ook
  expliciete devDependency) gebundeld tot één IIFE (`src/sw/bundle.ts`, plugin `pushServiceWorker()` in
  `vite.config.ts`) en als `dist/push-sw.js` (~20 KB) uitgegeven, vóór vite-plugin-pwa `sw.js` maakt. Geen
  overstap naar injectManifest: `workbox.importScripts`, precache en de navigate-denylist (`/api/`, `/_/`,
  `/s/`) blijven gelijk (gecontroleerd in de gebouwde `sw.js`). `src/sw/bundle.test.ts` bewaakt dat de bundel
  geen React, Dexie, hooks, `node_modules`, `localStorage`, `window` of `document` meetrekt. Daarvoor zijn de
  1RM-formules naar het pure `features/training/lib/oneRM.ts` verhuisd (`hooks/useProgress` exporteert ze nog).
- **Lezen:** rauwe IndexedDB, `indexedDB.open('TrackerDB')` **zonder versie**, één readonly-transactie over
  `settings`, `workouts`, `exercises`, `schemas`, `habits`, `habitLogs`, `bodyWeights`. Bestaat de database niet,
  dan wordt het aanmaken afgebroken (geen lege v1-database die Dexie in de war brengt); `onversionchange` sluit
  hem, zodat de service worker een app-upgrade nooit blokkeert. Alle workouts worden gelezen (rotatie, streak en
  de 26-weekse krachtindex van het weekoverzicht hebben historie nodig; de app is persoonlijk en klein).
- **Beslissen + tekst:** het pure `buildReminderNotification` (`features/training/lib/reminderNotification.ts`,
  Vitest) leidt de feiten af zoals de Home-kaarten (tombstones, gearchiveerde habits en lopende trainingen eruit),
  roept `dueReminders` aan en maakt één melding: de regel van de belangrijkste soort (volgorde training, streak,
  habits, wegen, weekoverzicht) + " · en N meer". Teksten = die van de kaarten: "Vandaag: Push aan de beurt ·
  2 habits open" / "Vandaag: tijd om te trainen" (is training de leidende regel, dan telt habits niet nog eens mee in "en N meer"), "Nog 3 habits open vandaag", "Tijd om je gewicht in te vullen",
  "Je reeks van 12 weken loopt gevaar: deze week nog niet getraind", en `weekReviewSummary`. Alleen aantallen
  (en de schemadagnaam), nooit gewicht, habit- of oefeningnamen. Tag `tracker-reminder` (vervangt een lokale melding) met `renotify: true`, zodat een tweede push die dag
  (een andere soort) weer opvalt. Klokspeling: is lokaal niets due, dan rekent de worker nog eens met `now` + 2 min
  (`buildReminderNotificationWithGrace`): de server pusht in de cron-minuut en een telefoonklok kan een paar
  seconden achterlopen.
- **Tikken:** leidt het weekoverzicht, dan `/week`, anders de app. Een open app-venster (niet `/_/`, `/api/` of
  `/s/`) krijgt focus en wordt zo nodig naar `/week` genavigeerd; lukt navigeren niet (venster niet door deze
  worker beheerd), dan opent een nieuw venster. Alleen URL's binnen de scope.
- **`lastRemindedOn`:** een service worker heeft geen localStorage. Hij houdt een eigen kleine database
  `tracker-push-sw` bij (store `shown`: soort → lokale dag waarop hij die soort noemde). Komt er later die dag nog
  een push (bijv. eerst training om 18:00, dan habits om 20:00), dan noemt hij alleen de nieuwe soort. De
  app-kaarten houden hun eigen localStorage-dagen; de server dedupliceert per dag en soort en is de bron van
  waarheid voor *of* er een push komt. `clearAllData()` (uitloggen/wissen) verwijdert die database.
- **Terugval:** "Tracker · Er staat iets voor je klaar" als de database ontbreekt of niet te lezen is (time-out
  5 s), of als lokaal niets due is (lokale gegevens lopen achter of voor op de server, of je hebt intussen gelogd).
  Elke stap is afgevangen: een push toont altijd een melding en geeft geen uncaught error.

### Niet te verifiëren hier, na de deploy testen op een telefoon

Wel getest: de tekstopbouw (Vitest), de bundelinhoud, de gebouwde `sw.js`/`push-sw.js`, en de gebouwde
`push-sw.js` in Node met een nep-`self` (zonder IndexedDB → terugvaltekst; tik → `/week`, vreemde URL → scope).
Niet getest: een echte push naar een echte telefoon, het lezen van de echte Dexie-database in een service worker,
en iOS (Safari, beginscherm-app). De eigenaar test per soort (zet de tijd een paar minuten vooruit, app dicht):
training (tekst met schemadag + open habits), habits (aantal open), wegen (geen gewicht), streak (aantal weken,
alleen zonder training deze week en ≥ 2 weken reeks), weekoverzicht (regel "Jouw week: …", tik opent `/week`),
twee soorten tegelijk ("… · en 1 meer"), en na uitloggen/zonder gegevens de terugvaltekst. Let op iOS: daar is het
lezen van IndexedDB in een push-event het minst zeker; dan verschijnt de terugvaltekst.
