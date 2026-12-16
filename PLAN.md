# Liefo – Plan

Liefo ist ein Prototyp einer Liefer-Dispatch-Plattform nach dem Prinzip von Uber Eats, Wolt und Lieferando. Restaurants melden Bestellungen per API an eine Logistikfirma. Ein Dispatch-Dienst bündelt sie und verteilt sie an Fahrer. Kunden verfolgen die Lieferung live. Ein Simulator spielt Restaurants, Fahrer und Kunden, damit sich messen lässt, was die Optimierung bringt.

- Live-Demo: https://fcou1005.github.io/liefo/
- Lokal: `pnpm i && pnpm dev`
- Benchmark: `pnpm benchmark --seed 42 --minutes 180 --strategy naive,greedy,optimized`

Annahmen und verworfene Alternativen stehen in [DECISIONS.md](DECISIONS.md), referenziert als D-xx.

## 1. Architektur

```mermaid
flowchart LR
  subgraph Browser["Browser · Demo-Modus"]
    subgraph Leader["Leader-Tab"]
      UI1["React-UI"] <-- "postMessage" --> W["Sim-Worker"]
      W --> E[("packages/engine<br/>Store · State Machines · Dispatch<br/>ETA · Routing · Simulator")]
    end
    subgraph Followers["weitere Tabs"]
      UI2["React-UI<br/>Fahrer · Restaurant · Tracking"]
    end
    Leader <-- "BroadcastChannel liefo-v1<br/>Snapshot · Deltas · Kommandos" --> Followers
  end
  POS["Mock-Kasse #/pos"] -- "OpenAPI-Vertrag" --> AD["In-Browser-Adapter"]
  AD --> E
  G[("graph-stuttgart.bin.gz<br/>same-origin von Pages")] --> W
  CLI["pnpm benchmark (Node)"] --> E
```

Die gesamte Fachlogik liegt in `packages/engine` (TypeScript, ohne DOM). Der Browser, die Benchmark-CLI und später die Supabase-Edge-Function nutzen dasselbe Paket.

### 1.1 Repo-Struktur

```
liefo/
├─ packages/
│  ├─ engine/            reine Logik, vitest
│  │  └─ src/
│  │     ├─ model/       Entitäten, IDs, Store (In-Memory, D-07)
│  │     ├─ fsm/         State Machines Bestellung / Zuweisung / Fahrer
│  │     ├─ api/         Bestell-Adapter: Vertrag, Idempotenz, Duplikate, Webhooks
│  │     ├─ routing/     Graph-Format, Dijkstra/A*, Luftlinien-Fallback, Cache
│  │     ├─ dispatch/    Strategien naive | greedy | optimized, Hungarian, Bündel, Sequenzierung, Angebote, Entscheidungslog
│  │     ├─ eta/         Zubereitungs-Statistik, Fahrzeiten, Kunden-ETA-Fenster
│  │     ├─ sim/         Uhr, Nachfrage (Poisson), Fahrerverhalten, Störungen, Seed-RNG
│  │     ├─ kpi/         Kennzahlen, Snapshots
│  │     └─ config.ts    Gewichte und harte Grenzen
│  ├─ benchmark/         Node-CLI → Tabelle + CSV + benchmark.json
│  └─ graph-build/       Node-Skript: OSM (OPL) → Straßengraph-Binärdatei
├─ apps/web/             React + Vite + TS, Worker, MapLibre, PWA
├─ api/openapi.yaml      API-Vertrag Restaurant → Logistikfirma
├─ supabase/             erst ab M7
└─ .github/workflows/    deploy.yml · graph.yml · (keepalive.yml ab M7)
```

### 1.2 Laufzeit im Browser

- **Ein Tab rechnet, alle anderen spiegeln (D-03).** Beim Start bewirbt sich jeder Tab per Web Locks API um `liefo-leader`. Der Gewinner startet den Sim-Worker. Andere Tabs sind Follower: Sie erhalten über `BroadcastChannel('liefo-v1')` einen Voll-Snapshot und danach Deltas, und sie schicken Kommandos (z. B. „Angebot annehmen“, „Bestellung fertig“) an den Leader.
- **Übernahme:** Schließt der Leader-Tab, erhält ein Follower die Sperre und startet den Worker mit dem zuletzt empfangenen Snapshot. Der Engine-Zustand ist vollständig serialisierbar.
- **Worker-Protokoll:** `{type:'cmd', cmd}` hinein und `{type:'snapshot'|'delta'|'event'}` heraus. Die UI rendert nur aus dem gespiegelten Store.
- **Takt:** Die Sim-Uhr läuft in 1-s-Schritten Sim-Zeit. Bei 1×/5×/20× rechnet der Worker 1/5/20 Sim-Sekunden je Echtzeitsekunde. Die Benchmark-CLI rechnet ohne Wanduhr so schnell wie möglich.
- **Reset:** Er verwirft den Store und startet den Simulator mit demselben oder einem neuen Seed. Alle Tabs bekommen einen neuen Snapshot.

## 2. Datenmodell

Alle Entitäten tragen `companyId` (Logistikfirma), damit später mehrere Mandanten möglich sind (D-08). Der Demo-Store hält genau diese Entitäten als `Map<id, Entity>`. In M7 werden daraus gleichnamige Postgres-Tabellen.

| Entität | Wichtige Felder |
|---|---|
| `logistics_companies` | id, name |
| `restaurants` | id, companyId, name, location, address, apiKeyHash, webhookUrl, webhookSecret, prepStats {mean, var, n} |
| `customers` | id, companyId, name, phone, address, location, note |
| `orders` | id, companyId, restaurantId, customerId, externalId, status, volume S/M/L, paid, orderedAt, promisedAt, estPrepMin, readyAt, acceptedAt, pickedUpAt, deliveredAt, trackingToken, deliveryCode, possibleDuplicateOf, firstEta, currentEta |
| `order_items` | id, orderId, name, qty, unitPriceCents |
| `order_events` | id, orderId, entity (order/assignment), from, to, at, actor, data – Audit-Log jeder Statusänderung |
| `drivers` | id, companyId, firstName, pin (Demo), vehicleId, status, location, rejectCount, ordersInShift |
| `vehicles` | id, type bike/ebike/car, speedFactor, capacity (Volumeneinheiten) |
| `shifts` | id, driverId, plannedStart, plannedEnd, startedAt, endedAt |
| `driver_locations` | driverId, shiftId, at, location – nur bei aktiver Schicht (D-17) |
| `offers` | id, orderIds[], driverId, routePlanId, sentAt, expiresAt, response accepted/rejected/timeout, respondedAt, attempt |
| `bundles` | id, orderIds[], restaurantIds[], createdAt |
| `route_plans` | id, driverId, bundleId?, status planned/offered/active/done, createdAt |
| `route_stops` | id, routePlanId, seq, kind pickup/dropoff, orderId, location, eta, arrivedAt, doneAt |
| `assignments` | id, orderId, driverId?, status, routePlanId – Zuweisungs-State-Machine je Bestellung |
| `dispatch_decisions` | id, orderId, at, strategy, candidates[{driverId, job, cost, breakdown, feasible, reason}], chosen, reason |
| `kpi_snapshots` | at, strategy, Kennzahlen (Abschnitt 8) |
| `api_keys`, `idempotency_keys`, `webhook_deliveries` | Infrastruktur für API und Webhooks |

`assignments`, `dispatch_decisions`, `api_keys`, `idempotency_keys` und `webhook_deliveries` gehen über die Mindestliste hinaus (D-09).

## 3. Statusmodelle

Die Übergänge stehen als Tabellen in `fsm/`. `transition(entity, event)` liefert den neuen Zustand oder wirft `InvalidTransitionError`, und jeder erlaubte Übergang schreibt ein `order_event`.

**Bestellung:** `created → accepted → preparing → ready → picked_up → delivered`
Nebenzweige: `created → rejected`; `created|accepted|preparing|ready → cancelled`; `picked_up → failed` (Kunde nicht angetroffen o. Ä.).

**Zuweisung (je Bestellung):** `unassigned → offered → assigned → driver_at_restaurant → picked_up → driver_at_customer → delivered`
Rückwege: `offered → unassigned` (Ablehnung/Timeout), `assigned|driver_at_restaurant → unassigned` (Fahrerausfall/Storno). Endzustände: `delivered`, `cancelled`, `failed`.

**Fahrer:** `offline → idle → offered → to_restaurant → waiting_at_restaurant → to_customer → returning → idle`
Dazu `offered → idle` (Ablehnung), `to_customer → to_restaurant` (nächste Abholung im Bündel), `to_customer → to_customer` (nächste Zustellung), `returning → offered` und Angebote während einer laufenden Tour (Einfügen, D-14). `idle → offline` nur ohne offene Stopps.

## 4. API Restaurant → Logistikfirma

Der Vertrag steht in `api/openapi.yaml` (OpenAPI 3.1). Die Doku wird mit Redoc als statische Seite unter `/liefo/api/` veröffentlicht.

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/v1/orders` | Bestellung anlegen. Header `X-Api-Key`, `Idempotency-Key`; mit `preorder: true` bei geschlossenem Restaurant 202 `preordered`, gesendet zur Öffnung (D-773); mit `preorder_at` (ISO, 10 min bis 7 Tage voraus, zur Öffnungszeit) 202 `preordered` für eine Wunschzeit, Webhook `order.preordered` (D-807) |
| GET | `/api/v1/preorders` | Vorbestellungen des Restaurants mit Inhalt (D-783) |
| POST | `/api/v1/preorders/cancel` | Vorbestellung zurücknehmen, Body `{ id }`; Webhook `order.preorder_cancelled` (D-783, D-785) |
| POST | `/api/v1/preorders/update` | Andere Zeit für eine Vorbestellung, Body `{ id, send_at }` (5 min bis 7 Tage voraus, sonst 400; geschlossen 409); Webhook `order.preorder_updated` (D-808) |
| GET | `/api/v1/orders/{id}` | Status, Fahrer (Vorname), ETA |
| POST | `/api/v1/orders/{id}/accept` · `/reject` | Annahme/Ablehnung durchs Restaurant |
| PATCH | `/api/v1/orders/{id}/prep-time` | geänderte Zubereitungszeit |
| POST | `/api/v1/orders/{id}/ready` | Fertigmeldung |
| POST | `/api/v1/orders/{id}/cancel` | Storno |
| POST | `/api/v1/orders/{id}/confirm-duplicate` | mögliche Doppelbestellung bestätigen oder verwerfen |

- **Idempotenz:** Der Schlüssel gilt je API-Key 24 h. Gleicher Schlüssel mit gleichem Body liefert die ursprüngliche Antwort (`200`, dieselbe Bestellung). Gleicher Schlüssel mit anderem Body ergibt `422 idempotency_key_reuse`.
- **Duplikat:** Gleiches Restaurant, Adresse gleich (normalisiert oder Koordinate ≤ 25 m) und gleiche Positionen (Multiset) innerhalb von 10 min → `possibleDuplicateOf` wird gesetzt. Die Bestellung bleibt `created`, bis das Restaurant bestätigt.
- **Webhooks:** Events `order.status_changed`, `assignment.status_changed`, `eta.updated`. Signatur `X-Liefo-Signature: t=<unix>,v1=<HMAC-SHA256(secret, t + "." + body)>`. Retry nach 10 s, 1 min, 5 min, 30 min, dann `dead`. Im Demo-Modus landen die Zustellungen samt Signatur im Webhook-Log der Oberfläche.

Der In-Browser-Adapter (`engine/api/adapter.ts`) implementiert dieselben Handler als Funktionen `(request) → response`. Mock-Kasse und Simulator rufen nur diese Funktionen auf, nie den Store direkt.

## 5. Dispatch

Alle Strategien implementieren

```ts
interface DispatchStrategy {
  id: 'naive' | 'greedy' | 'optimized';
  tickIntervalSec: number;
  plan(ctx: DispatchContext): DispatchPlan; // Angebote, Einfügungen, Entscheidungslog
}
```

Angebot, Timeout (45 s), Neuvergabe und Ablehnungs-Malus erledigt ein gemeinsamer `OfferManager`. So unterscheiden sich die Strategien nur in der Planung.

- **naive** (Takt 1 s): Jede angenommene Bestellung geht sofort an den nächstgelegenen freien Fahrer (Luftlinie), ohne Bündelung.
- **greedy** (Takt 5 s): Bestellungen in Eingangsreihenfolge an den freien Fahrer mit der kürzesten Fahrzeit zum Restaurant (Straßengraph). Einfache Bündelung beim Vergeben: Wartet eine zweite offene Bestellung desselben Restaurants, deren Essen höchstens 5 min früher oder später fertig wird, und reicht die Kapazität, fährt sie in derselben Tour mit.
- **optimized** (Takt 15 s, Rolling Horizon):
  1. Pool bilden: alle Bestellungen `accepted|preparing|ready` mit Zuweisung `unassigned`, alle Fahrer `idle|returning` und Fahrer mit laufender Tour (als Einfüge-Kandidaten).
  2. Fahrzeiten: eine Dijkstra-Suche je Fahrer und je Restaurant (one-to-many), gecacht je Takt.
  3. Bündel-Kandidaten: Paare (konfigurierbar bis Tripel) mit gleichem Restaurant oder Restaurants ≤ 400 m auseinander, Fertigzeiten ≤ 5 min auseinander (ab jetzt gemessen, D-31), Umweg ≤ 8 min je Bestellung gegenüber Direktlieferung, Kapazität reicht. Ein Bündel wird nur gebildet, wenn es gegenüber Einzelfahrten Kosten spart. Bei Fahrermangel zählt der vermiedene Wartezuschlag mit. Die überschneidungsfreie Auswahl ist exakt bei ≤ 12 Kandidaten, sonst greedy nach Einsparung (D-12).
  4. Einfügen in laufende Touren: Die neue Abholung kommt direkt vor oder nach einer offenen Abholung im gleichen oder nahen Restaurant, die Zustellung an die günstigste Stelle danach (D-32). Alle Bestellungen der Tour müssen die harten Grenzen einhalten, und schon angenommene Bestellungen dürfen sich höchstens um die konfigurierte Toleranz verspäten. Nimmt der Fahrer an, werden die Stopps in seine laufende Tour übernommen.
  5. Verzögerte Zuweisung: Ein Job kommt erst in die Matrix, wenn `Fahrzeit(bester Fahrer → Restaurant) + Übergabepuffer ≥ Restzubereitungszeit − Toleranz` (Standard 2 min) oder sein Zeitpuffer bis zur harten Grenze knapp wird.
  6. Kostenmatrix Job × (freie Fahrer + fahrende Fahrer für Einfügungen + „nicht jetzt“ je Job). Unzulässige Paare bekommen Kosten ∞. „Nicht jetzt“ kostet so viel wie das Aufschieben (D-30). Gelöst mit eigenem Hungarian-Algorithmus (O(n³), D-11).
  7. Stoppreihenfolge je Fahrer: bis 6 Stopps Brute Force über alle Permutationen mit Abholung vor Zustellung, darüber Einfüge-Heuristik + Local Search (Relocate, 2-opt) mit Präzedenzprüfung.
  8. Angebot an den gewählten Fahrer. Bei Ablehnung oder Timeout wird der nächstbeste zulässige Kandidat aus dem Entscheidungslog neu bewertet. Gibt es keinen, kehrt der Job in den Pool zurück.

**Kostenfunktion** (`config.ts`, in der Dispatcher-Konsole änderbar):

```
cost = w_delivery · Lieferzeit_min
     + w_late     · max(0, Ankunft − Zusage)_min²
     + w_foodWait · Essenswartezeit_min
     + w_drvWait  · Fahrerwartezeit_min
     + w_emptyKm  · Leerkilometer
     + w_fair     · (Aufträge_Fahrer − Ø Aufträge)
     + w_reject   · Ablehnungen_Fahrer_letzte_60min
```

**Harte Grenzen:** Lieferzeit ≤ 50 min, Essenswartezeit ≤ 10 min, maximale Bündelgröße, Kapazität, Umweg, Tourende ≤ Schichtende + 10 min. Ist für Lieferzeit oder Essenswartezeit keine einhaltende Option frei, wird die Überschreitung zur quadratischen Strafe statt zum Ausschluss, weil Warten die Lieferung nur später macht (D-25). Das Log vermerkt das.

**Entscheidungslog:** Je Takt und Bestellung werden die Kandidaten mit Kostenaufschlüsselung, die Gründe für Unzulässigkeit, die Wahl und eine Kurzbegründung gespeichert. Die Dispatcher-Konsole zeigt das als „Warum dieser Fahrer?“.

## 6. ETA

- **Zubereitung:** je Restaurant exponentiell gewichteter Mittelwert und Varianz (α = 0,2) aus den beobachteten Zeiten zwischen `accepted` und `ready`, Startwert aus `estPrepMin`.
- **Fahrzeit:** Kantenlänge / Profilgeschwindigkeit × Fahrzeugfaktor × Tageszeitfaktor. Das Auto bekommt im Berufsverkehr den Faktor 1,3, Rad/E-Bike 1,0.
- **Puffer:** 3 min bei Abholung, 2 min bei Zustellung.
- **Verzug der Fertigmeldung:** je Restaurant gleitendes Mittel aus Übergabe minus gemeldeter Fertigzeit, ab 3 Abholungen in der Planung, Flag ab Ø 150 s oder 2 Fahrer-Meldungen (D-41).
- **Kunden-ETA:** Mitte = geplante Ankunft laut Route. Das Fenster ergibt sich aus der Streuung von Zubereitung und Fahrzeit (±1,28 σ, auf Minuten gerundet, Breite 6–15 min), z. B. „19:42–19:50“. Neuberechnung bei jedem Takt und jedem Statuswechsel. Die erste Zusage wird eingefroren, die Abweichung davon ist ein KPI.

## 7. Routing und Straßengraph

- **Build (`graph.yml`, manuell + monatlich):** Download des Geofabrik-Extracts `regierungsbezirk-stuttgart-latest.osm.pbf`, `osmium extract -b 9.03,48.69,9.32,48.87`, `osmium tags-filter w/highway`, `osmium cat -f opl`. Danach liest `packages/graph-build` die OPL-Datei, reduziert auf Kreuzungen und Endpunkte, speichert die Zwischenpunkte als Polyline und schreibt `graph-stuttgart.bin.gz` (Ziel ≤ 10 MB). Die Datei wird als Asset des Releases `graph-latest` hochgeladen.
- **Format:** Knoten als int32-Koordinaten (×1e7), Kanten als CSR-Adjazenz (Ziel, Länge dm, Straßenklasse, Flags Rad/Auto), Geometrie delta-kodiert. Einbahnstraßen werden als gerichtete Kanten abgebildet (für Rad mit `oneway:bicycle=no`). Wohnstraßen werden für die Kundenadressen markiert.
- **Auslieferung:** `deploy.yml` lädt das Release-Asset beim Build herunter und legt es in die Pages-Seite. Es kommt so same-origin vom Pages-Server, nicht aus dem Repo (D-05).
- **Im Worker:** Dekomprimierung per `DecompressionStream('gzip')`, A* für Einzelrouten (Geometrie für die Karte), Dijkstra one-to-many für die Kostenmatrix, LRU-Cache für Fahrzeiten.
- **Fallback:** Fehlt der Graph oder lädt er nicht, gilt Luftlinie × 1,35 mit Profilgeschwindigkeit, und die Karte zeigt gerade Linien. M1 läuft vollständig damit.

## 8. Simulator und KPIs

- **Nachfrage:** inhomogener Poisson-Prozess je Restaurant (Thinning). Basisrate 2,4/h × Popularität × Tagesprofil mit Mittagsspitze (12:30) und Abendspitze (19:15). Benchmark ab 11:00, Demo ab 12:00 (kurz vor der Mittagsspitze).
- **Kunden:** Zufallspunkte auf Wohnstraßen im Umkreis ≤ 4 km um das Restaurant; im Fallback Zufallspunkte im Radius. Namen, Telefonnummern und Codes sind synthetisch.
- **Stammdaten:** 8 fiktive Restaurants in Stuttgart-Mitte, -West und -Süd, darunter zwei Paare ≤ 400 m auseinander (Restaurant-übergreifendes Bündeln). 18 Fahrer: 7 Fahrrad, 6 E-Bike, 5 Auto, mit versetzten Schichten (mittags 11, abends 9 im Dienst, D-33, D-78).
- **Fahrer:** Sie fahren die Routengeometrie mit Profilgeschwindigkeit ab und antworten auf Angebote nach 3–20 s.
- **Störungen:** Restaurant verspätet sich (15 %, +5–15 min), Fahrer lehnt ab (10 %), Storno (2 %).
- **Reproduzierbarkeit:** Ein Seed speist getrennte RNG-Ströme (Nachfrage, Zubereitung, Störungen). Ablehnungen hängen deterministisch an (Seed, Bestellung, Fahrer, Versuch). Alle Strategien sehen dadurch dieselbe Nachfrage (D-15).

| KPI | Definition |
|---|---|
| Lieferzeit Ø / P90 | deliveredAt − orderedAt |
| Pünktlich | Anteil deliveredAt ≤ promisedAt |
| Essenswartezeit | max(0, pickedUpAt − readyAt) |
| Fahrerwartezeit | max(0, readyAt − arrivedAtRestaurant) |
| Bündelungsquote | Anteil zugestellter Bestellungen in Touren mit ≥ 2 Bestellungen |
| Aufträge / Fahrerstunde | zugestellt / Σ aktive Schichtstunden |
| km / Auftrag, Leer-km-Anteil | gefahrene km / zugestellt; km ohne Essen an Bord / gesamt |
| Annahmequote | angenommene / gesendete Angebote (Timeout = nicht angenommen) |
| ETA-Genauigkeit | Ø \|deliveredAt − Mitte der ersten Zusage\|, Anteil im ersten Fenster |

Gemessen werden Bestellungen, die im Messfenster eingehen. Danach läuft die Simulation höchstens 60 min nach, bis alle zugestellt sind.

## 9. Oberflächen (Hash-Routen, deutsch)

| Route | Inhalt |
|---|---|
| `#/dispatch` | Karte (Fahrer nach Status gefärbt, offene Bestellungen, Routen, Bündel), Umzuweisen, KPI-Leiste, Sim-Steuerung (Start/Pause, 1×/5×/20×, Strategie, Seed, Reset), Gewichte, Entscheidungslog |
| `#/restaurant/:id` | Eingang annehmen/ablehnen, Zubereitungszeit, „Fertig“, Duplikat-Rückfrage, Fahrer + Ankunfts-ETA, Webhook-Log |
| `#/pos` | Bestellung von Hand anlegen über den API-Vertrag |
| `#/driver` | PWA: PIN-Login, Schicht, Angebot mit 45-s-Countdown (Ton + Vibration), Stoppliste, Navi-Links (Apple Maps / Google Maps / OsmAnd), Status-Buttons, 4-stelliger Kunden-Code |
| `#/t/:token` | Kunden-Tracking: Zeitleiste, ETA-Fenster, Fahrerposition erst ab Abholung, nur Vorname |
| `#/kpi` | Benchmark-Vergleich und Verlauf über die Commits |
| `#/dispatch?live=1` | Reiter „Live“: Dispatch-Token, Live starten/fortsetzen/übernehmen, API-Keys der Sitzung, curl-Beispiel, empfangene Webhooks |
| `#/driver?live=1`, `#/t/:token?live=1` | Fahrer-Handy und Kunden-Tracking im Live-Modus: lesen über die Edge Function statt aus der Simulation, Web-Push-Opt-in |
| `#/admin/keys` | Erzeugt den Konsolen-Token im Browser und zeigt nur dessen Hash zum Registrieren (D-40) |

Meldet sich ein Mensch in der Fahrer-PWA an, übernimmt er die Entscheidungen dieses Fahrers (Angebote, Status-Buttons). Die Bewegung bleibt simuliert (D-16).

## 10. CI/CD

- **`deploy.yml`** (Push auf `main`): `pnpm i` → Typecheck → vitest → Graph-Asset laden (falls vorhanden) → Benchmark (Seed 42, 180 min, alle Strategien) → `benchmark-history.json` der Live-Seite laden und anhängen (D-06) → Vite-Build mit `base=/liefo/` → Redoc-Build → Playwright-Smoke gegen `vite preview` unter `/liefo/` → `actions/upload-pages-artifact` → `actions/deploy-pages`.
- **`graph.yml`** (manuell + monatlich am 1.): Graph bauen, Größe prüfen, Release `graph-latest` ersetzen.
- **`keepalive.yml`** (alle 3 Tage, 05:17 UTC): Leseabfrage auf `keepalive` mit dem Publishable Key und `GET /health` der Function.

## 11. Meilensteine

Jeder Meilenstein endet lauffähig, mit grünen Tests, 5 Sim-Minuten Probelauf, Kurzbericht und Commit.

| | Inhalt | Abnahme |
|---|---|---|
| **M1** Grundgerüst | Monorepo, `deploy.yml`, State Machines, Bestell-Adapter mit Idempotenz und Duplikaterkennung, Seed-Daten, Simulator im Worker mit Luftlinien-Fallback, Dispatcher-Karte live, Strategie naive | Pages-URL zeigt die laufende Simulation, Tests für Übergänge und Idempotenz grün |
| **M2** Routing | `graph.yml`, Graph-Format, Dijkstra/A* im Worker, Distanz-Cache, echte Routengeometrie | Graph ≤ 10 MB gzip, Kürzeste-Wege-Test auf Testgraph grün, Fahrer folgen Straßen |
| **M3** Matching + Timing | Kostenmatrix, Hungarian, verzögerte Zuweisung, OfferManager (Angebot/Timeout/Ablehnung/Malus), Entscheidungslog, greedy | Tests: keine Doppelzuweisung, Neuvergabe nach Timeout; „Warum dieser Fahrer?“ in der Konsole |
| **M4** Bündelung + Touren | Stacking, Einfügen in laufende Touren, Sequenzierung (Brute Force / Heuristik + Local Search) | Tests: Abholung vor Zustellung, Bündel-Grenzen; Bündel auf der Karte sichtbar |
| **M5** Oberflächen | Fahrer-PWA, Restaurant-Dashboard, Mock-Kasse, Kunden-Tracking, Webhook-Log, Tab-Sync | Tabs bleiben synchron, eine Bestellung lässt sich von der Kasse bis zur Zustellung von Hand durchspielen |
| **M6** Auswertung | Benchmark-CLI, Benchmark in `deploy.yml`, KPI-Dashboard mit Verlauf, README (Mermaid, Start, Algorithmus) | optimized schlägt naive messbar bei Seed 42; stabile Benchmark-Werte im Test |
| **M7** Live (nach OK) | Supabase, Migrationen, RLS, Edge Functions (API, Webhooks), Realtime, Web Push (VAPID), Keep-alive | echtes Handy bekommt ein Angebot per Push |

## 12. Live-Modus (M7)

```mermaid
sequenceDiagram
  participant R as Restaurant / Kasse
  participant F as Edge Function liefo
  participant DB as Postgres (RLS)
  participant K as Dispatcher-Konsole (Browser, Engine)
  participant H as Fahrer-Handy
  R->>F: POST /api/v1/orders (X-Api-Key)
  F->>DB: rpc_queue
  F-->>K: Realtime-Weckruf
  K->>F: /console/pull
  K->>K: Engine: Bestellung, Dispatch, Angebot
  K->>F: /console/push (Antwort, Store-Delta, Webhooks, Angebote)
  F->>DB: Antwort, Tabellen
  F-->>R: 201 (wartete auf die Antwort)
  F->>R: Webhook mit X-Liefo-Signature
  F->>H: Web Push „Neuer Auftrag“
  H->>F: /driver/state, /driver/act (X-Driver-Token)
```

- **Projekt:** Supabase `liefo` (`ypzqwdewnzuebpzjokcz`, eu-central-1, Free). Migrationen in `supabase/migrations/`, Function in `supabase/functions/liefo/` (Tests mit vitest und einer In-Memory-Datenbank).
- **Routen der Function:** `/api/v1/…` (Bestell-API nach `api/openapi.yaml`), `/console/{claim,pull,push,snapshot,reset,keys,status}` (`X-Dispatch-Token`), `/driver/{login,state,act,logout,subscribe,vapid}` (`X-Driver-Token`), `/track?token=`, `/sink/<restaurant>` (eingebauter Webhook-Empfänger), `/health`.
- **Datenschutz der Lesewege:** Das Handy bekommt eigenen Fahrer, offene Angebote und die zugehörigen Stopps, ohne PIN, Zustell-Codes, Tracking-Tokens und Restaurant-Secrets. Das Tracking zeigt den Vornamen und die Position erst ab Abholung.
- **Zugang ohne Eintippen von Secrets:** Konsolen-Token nur im Browser, in `console_tokens` steht sein Hash. VAPID-Schlüssel erzeugt die Function selbst im Supabase Vault (D-40).
- **Neu starten oder fortsetzen:** D-39. Entscheidungen: D-34 bis D-116.
- **Nach M7 ergänzt:** Abgleich Fertigmeldung gegen Übergabe mit Flag (D-41), automatische Ankunft nach 10 s am Stopp (D-42), Schnellspur für API-Antworten (D-43), Foto als Zustellnachweis (D-44), Schutz gegen PIN- und Code-Raten (D-45), Überlastschutz (D-46), Risiko-Score je Fahrer mit Bon-Check und Bildvergleich (D-47), Kundenrückmeldung (D-48), echtes GPS (D-49), Push an Kunden (D-50), Bereitschafts-Konsole (D-51), faire Warteschlange mit Puffer (D-52), Rechenzeit-Fix (D-53), Testkunden an echten Orten (D-54), nicht endlos am Tresen warten (D-55), Kunden-Hinweis bei hoher Auslastung und Testgrenze 100 Fahrer (D-56), Zustellung durch die Disposition bestätigen (D-57), Liefergebiet und Liefergebühr (D-58), Fahrerpausen (D-59), Lieferhinweis des Kunden (D-60), Kurznachrichten des Fahrers (D-61), ETA mit Warteschlange (D-62), Verdienst und Trinkgeld (D-63), Prognose, Schichtplan und Tagesabrechnung (D-64), stille Handys an die Simulation (D-65), Offline-Puffer (D-66), Seiten und Karte nachladen (D-67), Öffnungszeiten 11–23 Uhr (D-68), Karte ohne WebGL (D-69), Browser koppeln (D-70), feste Keys (D-71), Tageswechsel mit Tagesbericht (D-72), Aufbewahrung (D-73), Restaurant-Pause (D-74), Kundenstorno (D-75), Fahrerverteilung getestet und aus (D-76), Alarm (D-77), Abendspitze mit 9 Fahrern (D-78), Webhooks pro Versuch signiert und eingebauter Empfänger im selben Aufruf (D-79), Hinweis bei nicht angenommenen Bestellungen (D-80), ETA-Webhooks gedrosselt und Protokoll-IDs getrennt (D-81), Storno nach 10 min ohne Annahme (D-82), Prognose mit Kapazität unter Last (D-83), Tagesbericht je Stunde (D-84), Stresstest-Warnung (D-85), Sync-Takt (D-86), OSM-Ersatzkarte (D-87), Tagesabschluss räumt Reste ab (D-88), Bildschirm wach (D-89), manuell zuweisen und Fahrer sperren (D-90), Verlauf über die Tage (D-91), Code-Beispiele für die Kasse (D-92), Fortsetzen nach Neuladen, Tageswechsel und Lücke (D-93), Fahrer im Tagesbericht (D-94), Springer bei Überlast (D-95), Restaurant-Tablet mit `GET /api/v1/orders` (D-96), Offline-Alarm aufs Handy mit `pg_cron` (D-97), Function-Aufrufe im Free-Plan (D-98), Tablet liest aus der Datenbank (D-99), robuster Alarm (D-100), Tablet per Realtime (D-101), Nachtruhe (D-102), QR-Codes (D-103), Fahrer über 7 Tage (D-104), Server-Konsole in der Edge Function `liefo-tick` (D-105), Selbsttest am Morgen (D-106), Küchenbon am Tablet (D-107), Wochenbericht (D-108), Verlauf der Server-Läufe (D-109), Auslastung am Tablet (D-110), Verfügbarkeit pro Tag (D-111), Testbon und Webhook-Test (D-112), „Heute“ am Tablet (D-113), Überlast-Alarm (D-114), Verfügbarkeit als Leiste (D-115), Tagesabschluss am Tablet (D-116), Fahrer um Einspringen bitten (D-117), Monatsabrechnung (D-118), „Gestern“ am Tablet (D-119), Schichtwünsche (D-120), Bedarf neben den Wünschen (D-121), Schichtplan mit Zusage (D-122), Bargeld je Fahrer (D-123), Monatsabrechnung zum Drucken (D-124), Erinnerung am Vorabend (D-125), Absage durch den Fahrer (D-126), offenes Bargeld beim Tagesabschluss (D-127), Wochenansicht (D-128), bestätigte Schichten in der Prognose (D-129), Schicht tauschen (D-130), Alarm bei Nichterscheinen (D-131), geplant gegen gefahren (D-132), Verdienstgrenze je Fahrer (D-133), Quittung für die Bargeld-Abgabe (D-134), Wochenplan per Push (D-135), Hinweis auf fehlende Migration (D-136), Plan vorschlagen (D-137), Stundenzettel je Fahrer (D-138), wiederkehrende Wünsche (D-139), Push an Fahrer prüfen (D-140), Einrichtungs-Checkliste (D-141), Abwesenheit (D-142), Mein Monat in der Fahrer-App (D-143), Wochenstunden im Vorschlag (D-144), 18-Uhr-Meldung an die Disposition (D-145), offene Schicht ausschreiben (D-146), „Gesehen“ für Schichten (D-147), Schichten in den Kalender (D-148), Stundenzettel vom Fahrer bestätigen (D-149), Schichtlänge und Ruhezeit (D-150), Absage ausschreiben (D-151), Erinnerung zum Monatsanfang (D-152), Kalender-Abo (D-153), automatisch ausschreiben um 18 Uhr (D-154), Pausen im Stundenzettel (D-155), mehrere Schichten auf einmal absagen (D-156), Zuschlag für offene Schichten (D-157), Wochenplan als Aushang (D-158), „Heute noch frei“ (D-159), Tausch ohne Freigabe (D-160), steigender Zuschlag (D-161), wie letzte Woche (D-162), Zuverlässigkeit je Fahrer (D-163), Knöpfe im Push (D-164), Wochenplan als Link (D-165), Tagesbericht ohne Aufruf (D-166), unbesetzte Ausschreibung zurückziehen (D-167), lange Schicht teilen (D-168), Pünktlichkeit im Vergleich (D-169), Standardwoche (D-170), Bedarf von Hand (D-171), Einteilung zurückgeben (D-172), Knöpfe am Alarm-Handy (D-173), Sonntagsvorschau (D-174), Stunden je Fahrer im Monat (D-175), Standardwoche per Knopf (D-176), Warnung 2 Stunden vorher mit Zuschlag-Knopf (D-177), Einspringen in zwei Wellen (D-178), Rückgaben zählen und begrenzen (D-179), Bedarf von Hand gegen gemessen (D-180), Lücken per Knopf (D-181), Sondertage (D-182), offene Schichten in zwei Wellen (D-183), Mindeststunden je Fahrer (D-184), Knopf-Verlauf (D-185), Feiertage als Sondertage (D-186), nacheinander fragen (D-187), Wellen sichtbar und „Jetzt an alle“ (D-188), Meine Woche (D-189), Knopf-Link je Alarm-Handy (D-190), Sondertage abfragen (D-191), Zuschlag an Sondertagen (D-192), automatisch nacheinander fragen (D-193), Erinnerung an nicht angesehene Schichten (D-194), Reihenfolge beim Nacheinander-Fragen (D-195), Sondertage selbst abfragen (D-196), Deckung je Sondertag (D-197), Zuschlag je Sondertag (D-198), Alarm bei weiter nicht angesehener Schicht (D-199), Antworten beim Einzeln-Fragen (D-200), Alarm für Sondertage 2–3 Tage vorher (D-201), Obergrenze der Anfragen je Fahrer und Tag (D-202), kommende Sondertage in der Fahrer-App (D-203), „Nochmal erinnern“ (D-204), Bilanz des Einzeln-Fragens in der Sonntagsvorschau (D-205), Vorschlag für einen Sondertag (D-206), Ruhezeiten der Fahrer (D-207), Anfragen heute im Schichtplan (D-208), Alarm bei unbestätigten Sondertags-Wünschen (D-209), Rückblick auf Sondertage (D-210), Anfragen nach der Ruhezeit nachholen (D-211), ruhige Zeiten fürs Alarm-Handy (D-212), Vorschlag per Alarm-Knopf (D-213), Faktor aus dem Rückblick (D-214), Anfragen heute in der Fahrer-App (D-215), Vorschlags-Knöpfe für morgen und die Woche (D-216, D-225), Vorschau beim Ausschreiben (D-217), Protokoll der automatischen Schritte (D-218), „Heute keine Anfragen mehr“ (D-219), Warteliste (D-220), Teil einer offenen Schicht (D-221), wartende Hinweise in der Konsole (D-222), Ruhezeit und Warteliste in der Liste (D-223), Verdienstgrenze im Server-Vorschlag (D-224), Rollen der Alarm-Handys (D-226), gebündeltes Nachholen (D-227), Rückblick-Faktor auf kommende Sondertage (D-228), Zeit bis zur Übernahme und Zuschlag aus Erfahrung (D-229, D-230), Anfragen der Woche und in 30 Tagen (D-231, D-234), Ende der Ruhe am Morgen (D-232), wer getippt hat (D-233), Wetter im Bedarf (D-235). Neue Routen: `/pair/claim`, `/console/pair`, `/console/integration-key`, `/console/report(s)`, `/track/cancel`, `GET/PATCH /api/v1/restaurant`, `POST /api/v1/restaurant/pause`. Neue Function-Routen: `/track/note`, `/track/tip`, `/alarm/subscribe`, `/cron/watch`, `/console/alarm-code`, `/console/alarm-test`, `/console/stop`, `/console/rest`, `/console/server`; `/cron/weekly`, `/cron/overload`, `/console/webhook-test`, `GET /api/v1/today`, `/console/call-drivers`, `/console/wishes`, `/driver/wishes`, `/driver/wish`, `GET /api/v1/yesterday`, `/console/shift-confirm`, `/console/cash`, `/console/cash-handover`, `/driver/cash`, `/cron/wish-reminder`, `/cron/shift-reminders`, `/driver/shift-cancel`, `/driver/swap-offer`, `/driver/swap-take`, `/console/swap`, `/cron/cash-check`, `/cron/no-show`, `/cron/week-plan`, `/console/limit`, `/console/schema`, `/console/driver-devices`, `/console/driver-test-push`, `/driver/patterns`, `/driver/pattern`, `/console/setup`, `/driver/absences`, `/driver/absence`, `/driver/prefs`, `/driver/month`, `/console/open-shift`, `/console/open-shift-close`, `/console/open-shift-approve`, `/console/plan-settings`, `/driver/open-take`, `/driver/shift-seen`, `/driver/timesheet-ack`, `/driver/calendar`, `GET /calendar/<token>.ics`, `/cron/month-ack`, `/driver/shift-cancel-many`, `/driver/free`, `/cron/open-shifts` (auch `/cron/bonus-up`), `/console/shift-assign`, `/console/plan-link`, `GET /plan/<token>`, `/console/template`, `/console/need-profile`, `/driver/shift-return`, `/alarm/act`, `/cron/week-preview`, `/cron/call-wave`, `/console/shift-return-decide`, `/console/alarm-log`, `/console/open-shift-all`, `/driver/open-decline`, `/console/special-ask`, `/console/special-bonus`, `/cron/calm-flush`, `/console/calm-flush`, `/console/open-shift-preview`, `/console/alarm-phone-role`, `/driver/rest-today`, `/driver/shift-checkin`, `/driver/waitlist-leave`, `/console/health`, `/console/auto-undo`, `/console/alarm-phone-hours`, `/cron/rain-check`, `/driver/shift-late`, `/driver/lang`, `/console/alarm-phone-days`, `/cron/job-alarm`, `/console/alarm-phone-mute`, `/driver/sick`, `/driver/notice-read`, `/driver/shift-longer`, `/driver/shift-feedback`, `/console/notice`, `/console/saver`, `/alarm/today`, `/driver/well`, `/driver/message-read`, `/driver/shift-earlier`, `/console/driver-message`, `/console/driver-year`, `/console/driver-export`, `/console/driver-forget`, `POST /api/v1/orders/{id}/soon`, `/driver/message-reply`, `/console/personnel-no`, `/console/notice-remind`, `/console/driver-messages`, `/console/counter-alarm`, `/console/backup`, `/alarm/today-open`, `GET /api/v1/week`, `/console/eau`, `/console/shift-reopen`, `/console/backups`, `/console/backup-now`, `/console/backup-auto`, `/console/restore`, `/console/former-auto`, `/driver/my-data`, `/alarm/today-open-all`, `/console/backup-get`, `/console/month-close`, `/console/personnel-nos`, `/alarm/today-open-bonus`, `/console/restore-undo`, `/console/driver-groups`, `/console/privacy-log`, `/driver/messages`, `/alarm/today-open-bonus-undo`, `/console/notice-confirmations`, `/driver/instruction-confirm`, `/driver/cash-ack`, `/console/retention-clean`, `/console/datev-checked`, `/console/child-info`, `/alarm/today-backup`, `/console/leave`, `/console/worktime`, `/console/retention-auto`, `/console/first-instruction`, `/alarm/today-eau`, `/console/leave-notice`, `/console/leave-answer`, `/console/leave-carry`, `/console/cash-dispute`, `/console/wage-floor`, `/driver/leave-request`, `/driver/worktime`, `/console/record-fix`, `/console/employment`, `/console/leave-notice-auto`, `/console/show-rates`, `/console/backup-year`, `/alarm/today-leave`, `/console/leave-rules`, `/console/work-days`, `/console/record-answer`, `/console/record-dispute`, `/console/driver-check`, `/console/year-account`, `/driver/record-request`, `/driver/record-dispute`, `/alarm/today-record`, `/console/leave-round`, `/console/leave-answer-all`, `/console/leave-cover`, `/console/leave-feed`, `GET /leave/<token>.ics`, `/console/year-accounts`, `/console/record-log`, `/console/payroll-handover`, `/console/contract-hours`, `/driver/welcome-done`, `GET/POST /api/v1/closed`, `/console/replacement-rest`, `/console/closed-need`, `/console/closed-offer`, `/console/night-exam`, `/console/accounts`, `/console/shift-feed`, `GET /shifts/<token>.ics`, `/console/settle-suggest`, `/console/sick-cont`, `/console/sick-cert`, `/console/ice-boost`, `/console/youth-authority`, `/console/opening-hours`, `/console/wage-year`, `GET/POST /api/v1/opening-hours`, `/console/settle-take`, `/console/bem`, `/console/u-lists`, `/console/law-notice`, `/driver/sos`, `/driver/sos-state`, `/console/sos-ack`, `/alarm/sos-ack`, `/driver/nursing`, `/driver/sos-pos`, `/console/dispatch-phone`, `/console/u-rates`, `/console/parental-cut`, `/console/youth-instruction`, `/console/accident-filed`, `/console/paper-handed`, `/console/preorder-cancel`, `/console/probe-remind`, `/driver/accident`; Function `liefo-tick` mit `/cron/tick` und `/kick`. Zusätzliche Routen: `/driver/photo`, `/track/photo`, `/track/feedback`, `/track/subscribe`, `/console/photo`, `GET /api/v1/capacity`. Testwerkzeuge im Reiter „Live“: Lastgenerator mit Presets bis Dauerlast, „+10 Fahrer“, je Handy-Fahrer „Fahrt beenden“ und „Essen fertig“.

## 13. Tests (vitest, Playwright)

| Test | Ort | ab |
|---|---|---|
| Statusübergänge gültig/ungültig | `engine/fsm` | M1 |
| Idempotenz der Bestell-API, Duplikat-Flag | `engine/api` | M1 |
| Seed-Determinismus des Simulators | `engine/sim` | M1 |
| Kürzeste Wege auf Testgraph (gegen Floyd-Warshall) | `engine/routing` | M2 |
| Hungarian gegen Brute Force auf Zufallsmatrizen | `engine/dispatch` | M3 |
| Keine Bestellung zwei Fahrern zugewiesen (Invariante über ganze Simulation) | `engine/dispatch` | M3 |
| Neuvergabe nach Timeout und Ablehnung | `engine/dispatch` | M3 |
| Abholung vor Zustellung in jeder Route | `engine/dispatch` | M4 |
| Bündel-Grenzen: Umweg, Kapazität, Fertigzeit | `engine/dispatch` | M4 |
| Benchmark mit festem Seed stabil | `benchmark` | M6 |
| Smoke: Seite lädt unter `/liefo/`, Karte und Simulation laufen, Routen erreichbar | Playwright | M1 |
