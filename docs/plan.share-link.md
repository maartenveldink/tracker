# Plan: training delen via een deellink

Status: gebouwd (SHARE-0 t/m SHARE-R, PR #58-#62). Contract: `docs/shared-workout-format.md`;
review: `docs/review.share-link.md`.

## Besluiten (eigenaar)
1. Gedeeld wordt de samenvatting (hero, records, voortgang per oefening, sets); geen geschiedenis of
   persoonlijke gegevens.
2. Geldigheid kiesbaar (standaard 7 dagen, server-max 90), de eigenaar kan een link intrekken.
3. De publieke pagina is bewust open (token in de URL); registratie blijft gesloten.

## Wat er is
- **Client:** `lib/sharedWorkout.ts` bouwt de whitelist-payload, `lib/shareLink.ts` maakt/lijst/trekt in,
  `WorkoutShareSheet` is de UI (delen als afbeelding is vervangen; de tekst-deelknop blijft als terugval),
  `lib/swNavigation.ts` houdt `/s/` uit de service-worker-fallback.
- **Server:** collection `shared_workouts` (migratie `1764400000_...`), create-checks, cascade bij het
  verwijderen van een training (tombstone), dagelijkse cron, publieke route `GET /s/{token}`
  (200 / 404 / 410), strikte headers en CSP, alle gebruikerstekst geëscaped.
- **Tests:** pure logica in Vitest (`src/lib/sharedWorkout.test.ts`, `server/test/*.test.js`); de CI-e2e
  draait zonder backend en test alleen de uitgeschakelde staat. De server-keten is eenmalig end-to-end
  gecontroleerd met een lokale PocketBase 0.28.4 (zie de review).

## Na de deploy (door een mens)
- Rate limits aanzetten in PocketBase (regel voor `/s/`, 20 per 60 s, Guest) en **Trusted proxy** instellen.
- Handmatige eindcheck: link maken, openen in een privévenster en in WhatsApp, intrekken, training
  verwijderen.

## Open (follow-up)
- De titel tonen in het deelvenster vóór het maken (schema-/dagnamen kunnen persoonlijk zijn).
- `frame-ancestors 'none'` in de CSP; een nette HTML-pagina bij 429.
