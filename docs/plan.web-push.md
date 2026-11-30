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

- Privacy op zijn strakst: er reist niets mee; de melding is altijd "Tracker · Tijd om te trainen".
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
