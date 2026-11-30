# Training delen via publieke link: contract (SHARE-0)

Dit document is het **contract** voor "Training delen" op de samenvattingspagina. Drie workers
bouwen er parallel tegenaan: **S1** (server-opslag), **S2** (server-pagina) en **C** (client).
Wijk niet af van namen, types en grenzen hieronder; wijzig het contract eerst in dit document.

Fixtures (gebruik ze in tests): [`shared-workout.example.json`](shared-workout.example.json)
(volledig: PR, superset-ronde, unilateraal, "nieuw", "gelijk", "slechter") en
[`shared-workout.minimal.json`](shared-workout.minimal.json) (alleen verplichte velden).

Beveiliging en privacy (review, end-to-end-controle, aanbevolen rate limit): [`review.share-link.md`](review.share-link.md).

## 1. Overzicht en besluiten

"Training delen" maakt een **publieke deellink** `https://tracker.app.maartenveldink.nl/s/<token>`
naar een server-gerenderde HTML-pagina (PocketBase-hook) met de samenvatting van de training.

- Werkt zonder login, toont een voorbeeld in chat-apps (Open Graph), verloopt na X dagen
  (standaard 7, kiesbaar 1-90), kan worden ingetrokken.
- Gedeeld wordt de **samenvatting** (hero, records, voortgang per oefening, sets, spiergroep-volume),
  geen volledige geschiedenis en geen persoonlijke gegevens.
- De link is een **bevroren kopie** (snapshot): later bewerken van de training verandert de link niet.
  Wordt de training **verwijderd**, dan verdwijnen de links ook (zie 3.3).
- De pagina is server-gerenderde HTML, geen React, geen JS.
- Delen als afbeelding vervalt; de tekst-deelknop blijft als terugval. `og:image` is het vaste
  PWA-icoon `pwa-512x512.png`.
- Deze ene publieke route is akkoord (open met token); registratie blijft gesloten.
- Delen kan alleen met een backend (`backendConfigured()`) en ingelogd; zonder backend is er geen knop
  voor de link (alleen de tekst-terugval).

## 2. Payload `SharedWorkoutPayload` (versie 1)

De payload wordt **client-side** gebouwd uit wat de samenvatting al afleidt
(`summarizeWorkout`, `summaryHeadline`, `trainingConsistency`, `statsForWeek`, `volumePerMuscleGroup`;
geen nieuwe berekeningen) en opgeslagen als JSON in `shared_workouts.payload`. De server **leest**
hem alleen (en valideert de basis, zie 2.4); hij berekent niets.

### 2.1 TypeScript-type (implementatie komt in SHARE-C: `src/lib/sharedWorkout.ts`)

```ts
export const SHARED_WORKOUT_VERSION = 1;

export type SharedSetSide = 'left' | 'right';
export type SharedExerciseStatus = 'improved' | 'same' | 'worse' | 'new';

export interface SharedSet {
  /** Setnummer = `WorkoutSet.setNumber`, geheel >= 1. Bij superset = het rondenummer.
   *  Bij unilateraal delen de linker- en rechterrij hetzelfde `n`. */
  n: number;
  /** Alleen bij unilaterale oefeningen (`WorkoutSet.side`). Afwezig = bilateraal. */
  side?: SharedSetSide;
  /** kg, 0 = lichaamsgewicht/zonder gewicht. Max 1 decimaal, 0..1000. */
  weight: number;
  /** Herhalingen, geheel 0..1000. */
  reps: number;
}

export interface SharedExercise {
  /** Oefeningnaam (1..80 tekens), zoals `nameOf(exerciseId)`. */
  name: string;
  /** Superset-label "A".."Z". Aangrenzende oefeningen met hetzelfde label vormen één superset. */
  superset?: string;
  /** Vergelijking met vorige sessie van deze oefening (zie 2.3). */
  status: SharedExerciseStatus;
  /** true = nieuw persoonlijk record (`ExerciseResult.isPR`). */
  pr?: true;
  /** Gemiddeld geschat 1RM vandaag in kg (1 decimaal); alleen bij status != 'new'. */
  avg1RMKg?: number;
  /** avg1RMKg minus vorige sessie in kg (1 decimaal, mag negatief/0); alleen bij status != 'new'. */
  avg1RMDeltaKg?: number;
  /** Alleen voltooide sets (`isCompletedSet`), in volgorde van loggen; 1..100. */
  sets: SharedSet[];
}

export interface SharedHighlightPR {
  exercise: string;   // oefeningnaam
  oneRMKg: number;    // beste geschat 1RM van een set vandaag, 1 decimaal
  deltaKg: number;    // boven het oude record (> 0), 1 decimaal
}

export interface SharedHighlightImproved {
  exercise: string;
  deltaKg: number;        // gem. 1RM verschil (> 0), 1 decimaal
  repsDelta?: number;     // alleen als > 0 (zoals `momentSubline`)
  volumeDeltaKg?: number; // kg, geheel afgerond, mag negatief
}

export interface SharedMuscleVolume {
  name: string;      // Nederlandse naam van de spiergroep (`getMuscleGroupById().name`)
  volumeKg: number;  // geheel afgerond, >= 0
}

export interface SharedWorkoutPayload {
  v: 1;
  /** `schemaName` + (" - " + `schemaDayName`), of "Vrije training". 1..80 tekens. */
  title: string;
  /** Lokale startdatum van de training, `YYYY-MM-DD`. Géén tijdstip. */
  date: string;
  /** Netto duur in hele minuten (afgekapt, `floor(ms/60000)`, gepauzeerde tijd eraf), 0..1440. */
  durationMin: number;
  /** Hero uit `summaryHeadline` (Nederlands, kant-en-klaar). */
  headline: { celebrate: boolean; title: string; subline: string };
  totals: {
    /** Voltooide setrijen (= `summary.totalSets`; unilateraal telt links + rechts als 2). */
    sets: number;
    /** `Math.round(summary.volume)`, kg. */
    volumeKg: number;
    /** Aantal oefeningen met >= 1 voltooide set = `exercises.length` van de payload. */
    exercises: number;
  };
  highlights: {
    /** Nieuwe PR's; leeg array als geen. Max 60. */
    prs: SharedHighlightPR[];
    /** Oefeningen beter dan vorige keer (PR-oefeningen staan hier ook als hun gemiddelde steeg). Max 60. */
    improved: SharedHighlightImproved[];
  };
  /** Volume t.o.v. vorige sessie van dezelfde schema(dag); afwezig zonder vorige (`volumeDelta === null`). */
  delta?: { volumeKg: number };
  /**
   * Verouderd (links van vóór `consistency`): weken op rij getraind, >= 2. Wordt niet meer
   * geschreven; de validator en de pagina accepteren het nog zodat oude links blijven renderen.
   * Staat `consistency` er ook, dan wint `consistency`.
   */
  streak?: number;
  /**
   * Hoe consistent de eigenaar traint, zoals het was op het moment van deze training, over
   * **alle** voltooide trainingen (elk schema + vrije trainingen). Additief (v blijft 1);
   * afwezig zonder trainingen.
   */
  consistency?: {
    /** Opeenvolgende ISO-weken met >= 1 training, terug vanaf de week van de training. */
    streakWeeks: number;
    /** Trainingen per week over de laatste `windowWeeks` weken t/m de training, 1 decimaal. */
    avgPerWeek: number;
    /** 8 (laatste 56 dagen), of minder bij een kortere geschiedenis (hele weken sinds de eerste training, >= 1). */
    windowWeeks: number;
  };
  /** "Nde training deze week"; alleen meesturen als > 0 én de training in de huidige ISO-week valt. */
  weekCount?: number;
  /** In trainingsvolgorde; alleen oefeningen met >= 1 voltooide set. 1..60. */
  exercises: SharedExercise[];
  /** Volume per spiergroep, aflopend op volume. Afwezig/leeg als `muscleVolume.size === 0`. Max 30. */
  muscleVolume?: SharedMuscleVolume[];
  /** true als de client lijsten heeft ingekort wegens de grenzen in 2.4. */
  truncated?: true;
}

/** Strikte validatie (pure functie, in SHARE-C; ook voor het afkappen/weigeren aan clientzijde). */
export function isSharedWorkoutPayload(value: unknown): value is SharedWorkoutPayload;
/** Bouwt de payload uit de samenvattingsdata; gooit `SharedWorkoutTooLargeError` boven 64 KiB. */
export function buildSharedWorkoutPayload(input: BuildInput): SharedWorkoutPayload;
```

(`BuildInput` bepaalt SHARE-C zelf; het hoort niet bij het contract.)

### 2.2 Verboden in de payload (whitelist)

Alleen bovenstaande velden mogen erin. **Nooit**: user-id, e-mail/gebruikersnaam, notities
(`WorkoutExercise.notes`, `Workout.notes`), lichaamsgewicht, id's van workout/schema/schemadag/oefening,
`supersetGroup`-waarden (alleen het label A..Z), tijdstempels met tijd (`startedAt`, `completedAt`),
rust-/plan-/doelgegevens (`plannedReps`, `restSeconds`), geschiedenis van eerdere sessies.
`isSharedWorkoutPayload` weigert onbekende sleutels aan clientzijde (strikt); de **server** negeert ze.

### 2.3 Hoe de bestaande samenvatting hierop afbeeldt

| Payload | Bron (bestaande afleiding) |
|---|---|
| `title` | `workout.schemaName ?? 'Vrije training'` + `' - ' + schemaDayName` (zoals `WorkoutSummaryPage`) |
| `date` | lokale datum van `workout.startedAt` |
| `durationMin` | `floor((completedAt - startedAt - totalPausedMs) / 60000)` (zoals `formatDurationLong`) |
| `headline` | `summaryHeadline(summary)` |
| `totals.sets` / `volumeKg` | `summary.totalSets` / `Math.round(summary.volume)` |
| `highlights.prs` | `ExerciseResult.isPR && previousBest1RM !== null`: `{best1RM, best1RM - previousBest1RM}` |
| `highlights.improved` | `ExerciseResult.improved`: `comparison.todayAvg - previousAvg`, `repsDelta` (alleen > 0), `volumeDelta` |
| `delta.volumeKg` | `summary.volumeDelta` (al afgerond; weglaten bij `null`) |
| `consistency` | `trainingConsistency(history, workout.startedAt)` (`features/training/lib/consistency.ts`); weglaten als `avgPerWeek === 0` |
| `streak` | verouderd, niet meer geschreven |
| `weekCount` | `statsForWeek(upToThis, startedAt).sessions` (alleen als de training in de huidige week valt en > 0) |
| exercise `status` | `comparison === null` → `new`; `improved` → `improved`; `todayAvg === previousAvg` → `same`; anders `worse` (dezelfde strikte regel als `ComparisonLine`) |
| exercise `pr` | `ExerciseResult.isPR` |
| exercise `avg1RMKg` / `avg1RMDeltaKg` | `comparison.todayAvg` / `todayAvg - previousAvg` |
| `muscleVolume` | `volumePerMuscleGroup([workout], exerciseMap)` met `getMuscleGroupById(id)?.name ?? id`, afgerond |

Er is bewust **geen** `difference`/status per set: de samenvatting toont alleen per oefening
een vergelijking (de per-set-verschillen zijn van de live "Gedaan"-lijst en niet van de samenvatting).

**Afronding en eenheden.** Alle gewichten en 1RM-waarden in kg; gewichten/1RM met maximaal 1 decimaal
(`Math.round(x * 10) / 10`, JSON-getal met punt), `volumeKg` en `muscleVolume[].volumeKg` en
`volumeDeltaKg` als gehele getallen, `durationMin` geheel. De server formatteert in `nl-NL`
(komma als decimaalteken, punt als duizendtal: `12.450 kg`, `82,5 kg`).

**Superset.** De payload blijft een platte lijst in trainingsvolgorde. Aangrenzende oefeningen met
dezelfde `workoutExercise.supersetGroup` krijgen hetzelfde `superset`-label: de client kent letters toe
op volgorde van voorkomen (eerste groep `A`, tweede `B`, ...; max 26 groepen, daarboven geen label).
Een oefening zonder groep, of een groep van 1 oefening, heeft **geen** `superset`. De server toont
aangrenzende oefeningen met hetzelfde label als één blok "Superset A" en gebruikt `n` als **ronde**
(sets met gelijke `n` van de leden horen in één ronde). Een lid met minder sets heeft gewoon minder
rijen (geen lege plaatshouders). Groepen van 3+ vallen onder hetzelfde schema (alle leden, ronde = `n`).

**Unilateraal.** Elke links/rechts-rij is een eigen `SharedSet` met `side` en dezelfde `n`
(zoals `WorkoutSet.side`, volgorde L1, R1, L2, R2). De server toont ze per `n` op één regel
(`Set 1 · 20 kg · L 10 · R 10`; per-zijde-gewicht als de zijden verschillen). Staat er alleen één kant
(bv. rechts niet gelogd), dan toont de server alleen die kant. `totals.sets` telt beide rijen
(zoals de bestaande samenvatting).

**Zonder gewicht.** Een voltooide set met `reps > 0` en zonder gewicht heeft `weight: 0` en telt als set
(`isCompletedSet`) maar draagt 0 kg bij. De server toont `weight: 0` als `20 reps` zonder "0 kg".

### 2.4 Validatie en grenzen

| Veld | Regel |
|---|---|
| `v` | exact `1`; de server toont bij een andere waarde de 404-pagina |
| `title`, `exercises[].name`, `highlights.*[].exercise`, `muscleVolume[].name` | string, 1..80 tekens, geen stuurtekens (`\u0000-\u001f`, `\u007f`) |
| `headline.title` / `.subline` | string, 1..80 / 0..160 tekens |
| `date` | `^\d{4}-\d{2}-\d{2}$` en een bestaande kalenderdatum |
| `durationMin` | geheel 0..1440 |
| `totals.sets`, `totals.exercises` | geheel 0..6000 resp. 0..60 |
| `totals.volumeKg`, `muscleVolume[].volumeKg`, `delta.volumeKg`, `volumeDeltaKg` | geheel, `abs <= 10 000 000` (`volumeKg >= 0`) |
| `streak` (verouderd) | geheel 2..1000; `weekCount` geheel 1..50 |
| `consistency` | object met precies `streakWeeks` (geheel 0..1000), `avgPerWeek` (0,1..100, max 1 decimaal), `windowWeeks` (geheel 1..8) |
| `exercises` | array 1..60 |
| `exercises[].sets` | array 1..100 |
| `sets[].n` | geheel 1..1000; `side` ∈ `left`,`right` of afwezig; `weight` 0..1000 (max 1 decimaal); `reps` geheel 0..1000 |
| `exercises[].superset` | `^[A-Z]$` |
| `avg1RMKg`, `oneRMKg`, `deltaKg`, `avg1RMDeltaKg` | eindig getal, `abs <= 10 000`, max 1 decimaal |
| `highlights.prs`, `highlights.improved` | arrays 0..60 |
| `muscleVolume` | array 0..30 |
| totaal | `JSON.stringify(payload)` ≤ **64 KiB** (65 536 bytes UTF-8), gemeten zoals PocketBase opslaat: `<` `>` `&` tellen als 6 bytes (`\u003c`), zie `payloadBytes` |

**Bij overschrijding:**

- **Client (SHARE-C)** bouwt altijd een geldige payload: te lange strings worden afgekapt op 79 tekens +
  `…`, dubbele spaties/stuurtekens verwijderd; meer dan 60 oefeningen, 100 sets, 30 spiergroepen of 60
  highlights worden ingekort (laatste vallen af; `totals` blijft de echte aantallen houden) en `truncated: true` wordt gezet.
  Past het daarna nog niet in 64 KiB, dan **weigert de client** het delen met een melding (geen link).
  Een payload die `isSharedWorkoutPayload` niet haalt wordt nooit verstuurd.
- **Server (S1)** weigert bij het aanmaken (HTTP 400) als `v !== 1`, `title` > 80 tekens, de payload groter
  is dan 64 KiB of een van `title/date/totals/exercises` ontbreekt of een verkeerd basistype heeft. Hij doet
  geen volledige veld-voor-veld validatie (de client is de bron, de sleutel is de eigenaar).
- **Server-pagina (S2)** is **defensief**: negeert onbekende velden, slaat ongeldige of ontbrekende delen
  van de payload over (toont dan wat er wel is; ontbreekt `exercises`/`title`, dan de 404-pagina), zet getallen
  om via `Number()` + `isFinite` en **escapet alle tekst** (`& < > " '`). Geen `innerHTML`-achtige
  samenstelling zonder escapen; geen payload-waarde komt ongeëscaped in een attribuut, `<style>` of URL.

## 3. PocketBase-collection `shared_workouts` (S1)

Nieuwe migratie `server/pb_migrations/<ts>_add_shared_workouts.js`, tijdstempel later dan
`1730000000_add_autodate_fields.js`.

### 3.1 Velden

| Veld | Type | Details |
|---|---|---|
| `token` | text | verplicht, **uniek** (unique index), 22..64 tekens, patroon `^[A-Za-z0-9_-]{22,64}$`. Clientside gegenereerd met `crypto.getRandomValues` (16 bytes → base64url zonder padding = **22 tekens, 128 bits**). Nooit afgeleid van een id. |
| `owner` | relation → `users` | verplicht, `maxSelect: 1`, `cascadeDelete: true` |
| `workoutId` | text | verplicht, `^[a-z0-9]{15}$` (zie 3.2) |
| `payload` | json | verplicht, `maxSize: 65536` (bytes) |
| `title` | text | verplicht, 1..80 (kopie van `payload.title`, voor lijsten zonder de payload te laden) |
| `expiresAt` | date | verplicht |
| `created` | autodate | `new AutodateField({ name: 'created', onCreate: true })`; PocketBase >= 0.23 voegt hem niet vanzelf toe (zie migratie 1730000000) |

Indexen: `CREATE UNIQUE INDEX idx_shared_workouts_token ON shared_workouts (token)`,
`... (owner)`, `... (workoutId)`, `... (expiresAt)`. De `id` van het record is de PocketBase-standaard
en komt **nergens** in de payload of de URL; de link gebruikt uitsluitend `token`.

### 3.2 Wat `workoutId` betekent

`workoutId` = **de client-id van de workout** = `Workout.id` in Dexie (`newId()`: 15 tekens
`[a-z0-9]`) = de **record-id** van de rij in de PocketBase-collection `workouts`
(zie `src/db/index.ts` en `pushTable` in `src/lib/sync/engine.ts`: het record wordt met `id: row.id`
aangemaakt/bijgewerkt; er is geen aparte `clientId`). De `workouts`-collection
(`server/pb_migrations/1725000000_init_tracker.js`) heeft velden `user`, `data` (heel Dexie-document
als JSON), `clientUpdatedAt`, `deleted`. Het is bewust een **tekstveld, geen relation**: een relation met
cascade zou niets doen omdat een verwijderde workout daar een **tombstone** wordt (rij blijft,
`deleted: true`, `data` leeggemaakt, zie `deleteWorkout` en `src/db/workoutTombstone.ts`), en omdat het delen
niet mag falen als de workout nog niet naar de server gesynct is.

### 3.3 Verwijderen van de training ruimt de links op

Omdat een workout nooit echt van de server verdwijnt, regelt S1 de "cascade" met een hook in
`shareMaintenance.pb.js`: `onRecordAfterUpdateSuccess` (en `…DeleteSuccess`) op `workouts` — als het
record `deleted === true` is (of echt verwijderd wordt), verwijder alle `shared_workouts` met
`workoutId == record.id` én `owner == record.user`. Daarnaast verwijdert de client (SHARE-C) in
`deleteWorkout`-flow de links expliciet (best effort, vóór de tombstone) zodat het ook direct werkt.
Verwijderen van de gebruiker ruimt alles via `cascadeDelete` op.

### 3.4 API-regels

Alleen de eigenaar: `listRule`, `viewRule`, `createRule`, `deleteRule` = `@request.auth.id != '' && owner = @request.auth.id`.
`updateRule` = `null` (**geen update**, alleen superuser; intrekken = verwijderen, verlengen = nieuwe link).
**Geen publieke regels**: de publieke pagina loopt niet via de REST-API maar via een hook-route met `$app`.
Bij `create` moet `owner` gelijk zijn aan `@request.auth.id` (regel: `... && @request.body.owner = @request.auth.id`).

### 3.5 Limieten die de server afdwingt (S1, `onRecordCreateRequest("shared_workouts")`, pure regels in `lib/shareRules.js`)

- `token` voldoet aan het patroon (en is uniek; de unique index vangt botsingen op).
- `expiresAt` ligt tussen **nu + 1 uur** en **nu + 90 dagen** (client stuurt standaard nu + 7 dagen, kiesbaar 1-90).
- `payload` ≤ **65 536 bytes** (UTF-8 van `JSON.stringify`), `payload.v === 1`, `title` ≤ 80.
- Maximaal **50 actieve links per gebruiker** (`expiresAt > now`); de 51e geeft 400 met melding "Maximaal 50 actieve links".
- `workoutId` verwijst naar een niet-verwijderd `workouts`-record van dezelfde gebruiker (anders 400); zo kan niemand een
  link voor andermans workout-id maken. (Staat de workout nog niet op de server, dan moet de client eerst syncen;
  SHARE-C roept vóór het aanmaken `syncNow()` aan.)
- Geen update-route (zie 3.4).

### 3.6 Opruimen

Cron in `shareMaintenance.pb.js`: `cronAdd("shareCleanup", "17 3 * * *", ...)` dagelijks: verwijder `shared_workouts`
met `expiresAt < now - 1 dag`. De marge van 1 dag zorgt dat een net verlopen link nog de nette 410-pagina toont;
daarna is het 404. De publieke pagina controleert `expiresAt` zelf bij elk verzoek (niet afhankelijk van de cron).

## 4. HTTP-route `GET /s/{token}` (S2: `server/pb_hooks/share.pb.js`)

`routerAdd("GET", "/s/{token}", handler)`; PocketBase 0.28 (Go 1.22-router) beantwoordt `HEAD` automatisch mee
met dezelfde headers. De handler zoekt met `$app.findFirstRecordByData("shared_workouts", "token", token)`;
geen authenticatie, geen REST-regels. Een token dat niet aan `^[A-Za-z0-9_-]{22,64}$` voldoet geeft meteen 404 zonder database-query.
Het token komt **niet** in logs of in de HTML-body buiten de `og:url`.

| Status | Wanneer | Inhoud |
|---|---|---|
| **200** | token bekend, niet verlopen | volledig HTML-document (`<!doctype html>`, `lang="nl"`), geen JS, inline CSS |
| **404** | onbekend/ongeldig token (ook na opruimen) | korte nette pagina "Deze link bestaat niet (meer)." |
| **410** | `expiresAt <= now` (rij bestaat nog) | korte nette pagina "Deze link is verlopen." |

Alle drie dezelfde headers (ook bij 404/410):

```
Content-Type: text/html; charset=utf-8
X-Robots-Tag: noindex, nofollow
Referrer-Policy: no-referrer
Cache-Control: no-store
X-Content-Type-Options: nosniff
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'
```

Plus `<meta name="robots" content="noindex,nofollow">` en `<meta name="viewport">`.
Geen cookies, geen externe resources, geen webfonts (systeemfont); donker thema in lijn met de app.

### 4.1 Open Graph / Twitter (alleen bij 200)

De basis-URL komt uit env `TRACKER_PUBLIC_URL` (default `https://tracker.app.maartenveldink.nl`), **niet** uit de `Host`-header.

| Meta | Waarde |
|---|---|
| `og:type` | `website` |
| `og:site_name` | `Tracker` |
| `og:locale` | `nl_NL` |
| `og:url` | `<base>/s/<token>` |
| `og:title` | `payload.title`, bv. `Beentraining - Dag A` |
| `og:description` | delen met ` · ` (weglaten wat 0/ontbreekt): `<n> oefening(en) · <volume> kg · <duur> min`, bv. `5 oefeningen · 10.475 kg · 62 min`; bij een PR achteraan ` · 1 persoonlijk record` (`2` → `persoonlijke records`). Enkelvoud bij 1 (`1 oefening`). Zonder volume (bodyweight): `1 oefening · 2 sets · 18 min` (sets i.p.v. kg). Max 200 tekens. |
| `og:image` | `<base>/pwa-512x512.png`, plus `og:image:width`/`og:image:height` = 512 en `og:image:alt` = `Tracker` |
| `twitter:card` | `summary` (+ `twitter:title`, `twitter:description`, `twitter:image` gelijk aan de og-waarden) |
| `<title>` | `<title> · Tracker` |

Voorbeeld (fixture): `og:title` "Beentraining - Dag A", `og:description` "5 oefeningen · 10.475 kg · 62 min · 1 persoonlijk record".
Het `<title>`-element en alle meta-`content`-attributen worden attribuut-geëscaped.

### 4.2 Paginainhoud (200)

Volgorde: hero (`title`, datum in `nl-NL` lang, `headline`), totalen (duur, sets, volume, `delta`, consistentie, `weekCount`; de consistentieregel is gelijk aan de app-samenvatting:
`12 weken op rij · gem. 3,2× per week (laatste 8 weken) · 2e training deze week`, enkelvoud `1 week op rij` / `(laatste week)`,
streak 0 weggelaten; een oude link met alleen `streak` toont `6 weken op rij getraind`),
hoogtepunten (`highlights`), oefeningen (kaarten met naam, "PR"-badge, sets, vergelijkingsregel uit `status` + `avg1RMDeltaKg`
(`Gem. 1RM 100,6 kg, hoger dan vorige keer`; `new` = "Nog geen vorige sessie om mee te vergelijken."),
supersetblokken en links/rechts-regels zoals in 2.3), spiergroep-volume (staafjes met inline CSS), voettekst "Gemaakt met Tracker · verloopt op `<datum>`"
(`expiresAt`, alleen datum). Geen enkele link naar de app of naar gebruikersdata.

### 4.3 Botsingen met het pad `/s/`

Gecontroleerd in de repo:

- **React Router** (`src/App.tsx`): geen route onder `/s`; `*` stuurt naar `/start`. Een SPA-navigatie naar `/s/..` komt niet voor (de link wordt altijd extern geopend).
- **Service worker** (`vite.config.ts`, vite-plugin-pwa/Workbox): `navigateFallbackDenylist` is nu `[/^\/api\//, /^\/_\//]`.
  Zonder aanpassing stuurt de service worker een navigatie naar `/s/<token>` (ook van de eigenaar, in de geïnstalleerde PWA of
  in de browser waar de SW actief is) naar het precached `index.html`, waardoor de app opent i.p.v. de server-pagina.
  **Taak voor SHARE-C (`vite.config.ts`):** `navigateFallbackDenylist: [/^\/api\//, /^\/_\//, /^\/s\//]` (mét `/s/` + slash, zodat
  een eventuele route `/settings` niet geraakt wordt; `/settings` begint met `/se`, het patroon `^\/s\/` raakt hem niet).
  Verifieer in de e2e dat `page.goto('/s/<token>')` de serverpagina geeft (geen app-shell).
- **PocketBase `--publicDir`** (`server/entrypoint.sh`: `--publicDir=/pb_public`): de statische server is een catch-all (`/{path...}`) met
  laagste prioriteit; hook-routes zoals `/s/{token}` zijn specifieker en hebben voorrang (Go-mux-specificiteit; zo werkt `/api/...` ook naast de PWA).
  **S2 verifieert dit in een lokale run** (`curl -i /s/<token>` geeft de hook-respons, niet `index.html`) en meldt het als dat niet klopt.
- **Hook-routes laden** alleen uit `*.pb.js` in `pb_hooks/`; hulpbestanden in `pb_hooks/lib/*.js` (geen `.pb.js`) worden niet als hook geladen.

## 5. Verdeling en bestandseigenaarschap

Raak alleen je eigen bestanden aan; conflicten zijn zo uitgesloten.

| Worker | Eigen bestanden |
|---|---|
| **S1** (opslag) | `server/pb_migrations/*` (nieuwe migratie), `server/pb_hooks/shareMaintenance.pb.js` (create-regels via `onRecordCreateRequest`, cascade bij workout-tombstone, dagelijkse cron), `server/pb_hooks/lib/shareRules.js`, `server/test/shareRules.test.js` |
| **S2** (pagina) | `server/pb_hooks/share.pb.js`, `server/pb_hooks/lib/sharePage.js`, `server/test/sharePage.test.js`, **`vitest.config.ts`** (zie 5.1) |
| **C** (client) | `src/lib/sharedWorkout.ts` (+ `.test.ts`), `src/lib/shareLink.ts` (token, aanmaken/intrekken/lijst via `pb`), `src/features/training/pages/WorkoutSummaryPage.tsx`, nieuwe componenten, **`vite.config.ts`** (alleen de denylist uit 4.3), e2e (`e2e/`) |
| Niemand | `docs/shared-workout-format.md` en de twee fixtures zijn vast; wijzigen alleen via de foreman |

Gedeelde afspraken: veldnamen uit sectie 2 en 3 zijn letterlijk; fixtures zijn de enige gedeelde testdata
(S2 rendert ze, C valideert ze met `isSharedWorkoutPayload` en bouwt de minimale vanuit de samenvatting).

### 5.1 Pure server-logica testen in Node

- Hulpcode staat in `server/pb_hooks/lib/*.js` als **CommonJS**: `module.exports = { ... }`, zonder `import`, zonder
  PocketBase-globals (`$app`, `routerAdd`, ...) op moduleniveau: alleen pure functies die waarden in en uit geven.
  De `*.pb.js`-hooks zijn dun en doen alleen de koppeling.
- In een hook laadt je een lib **binnen** de handler (PocketBase-JSVM isoleert handlers):
  `const rules = require(`${__hooks}/lib/shareRules.js`)`. Niet op top-level van het `.pb.js`-bestand gebruiken.
- Tests: `server/test/*.test.js` (CommonJS, `require('../pb_hooks/lib/...')`), uitgevoerd door Vitest in Node. Ze staan bewust **buiten**
  `pb_hooks/` zodat ze niet in de server-image/hook-map terechtkomen.
- **S2 past `vitest.config.ts` aan** (één keer, voor beide server-workers): `include: ['src/**/*.test.ts', 'server/test/**/*.test.js']`.
  S1 hoeft er niet aan te komen; S1's testbestand wordt vanzelf opgepakt zodra S2 gemerged is. Tot dan draait S1 zijn test
  lokaal met `npx vitest run --config <eigen tijdelijke config>` of `node --test`, zonder de gedeelde config te wijzigen.
- Vergeet CLAUDE.md-regel niet: Vitest alleen voor pure logica, geen jsdom.

## 6. Volgorde en afhankelijkheden

S1, S2 en C zijn onafhankelijk te bouwen (alleen dit contract). Integratie: C maakt links via de REST-API
(`pb.collection('shared_workouts').create({ token, owner, workoutId, payload, title, expiresAt })`); S2 leest dezelfde
collection; S1 beschermt de invoer. Een end-to-end check (aanmaken → `GET /s/<token>` → intrekken → 404) hoort bij de integratie na merge.
