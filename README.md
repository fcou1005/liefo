# Liefo

Prototyp einer Liefer-Dispatch-Plattform nach dem Prinzip von Uber Eats, Wolt und Lieferando. Restaurants geben Bestellungen per API an eine Logistikfirma. Ein Dispatch-Dienst bündelt sie und verteilt sie an Fahrer, und Kunden verfolgen die Lieferung live. Ein Simulator spielt Restaurants, Fahrer und Kunden in Stuttgart, damit sich messen lässt, was die Optimierung bringt.

**Demo:** https://fcou1005.github.io/liefo/ · **KPI-Vergleich:** [#/kpi](https://fcou1005.github.io/liefo/#/kpi) · **API-Doku:** [/api/](https://fcou1005.github.io/liefo/api/)

Die Demo läuft vollständig im Browser, ohne Backend. Restaurants, Fahrer und Kunden sind fiktiv. Der [Live-Modus](#live-modus-m7) hängt dieselbe Engine an Supabase: echte Bestell-API, Fahrer-Handys mit Web Push, signierte Webhooks.

| Ansicht | Link | Hinweis |
|---|---|---|
| Dispatcher-Konsole | [#/dispatch](https://fcou1005.github.io/liefo/#/dispatch) | Karte mit Heatmap und Spuren, KPIs, Strategie, Zeitraffer, Regeln, „Warum dieser Fahrer?“, Suche, Filter, Ampel, Tastenkürzel (?), manuelles Umzuweisen mit Vorschau und Rückgängig, Tag nachspielen |
| Fahrer-App (PWA) | [#/driver](https://fcou1005.github.io/liefo/#/driver) | Demo-PINs 1001–1018, Angebot mit 45-s-Countdown, Ton + Vibration. Als App installiert startet sie im Live-Modus |
| Restaurant-Dashboard | [#/restaurant/rst_burgerwerk](https://fcou1005.github.io/liefo/#/restaurant/rst_burgerwerk) | „Küche selbst bedienen“ schaltet den Simulator für dieses Restaurant ab |
| Mock-Kasse | [#/pos](https://fcou1005.github.io/liefo/#/pos) | Bestellung über den API-Vertrag, Idempotenz zum Ausprobieren |
| Restaurant-Tablet | [#/tablet](https://fcou1005.github.io/liefo/#/tablet) | Nur Live-Modus: mit festem Key anmelden, annehmen mit Countdown, fertig melden, pausieren |
| Offline-Alarm | [#/alarm](https://fcou1005.github.io/liefo/#/alarm) | Handy mit Code aus der Konsole koppeln; Push, wenn die Konsole in der Öffnungszeit ausfällt |
| Kunden-Tracking | `#/t/<token>` | Link aus der Kasse oder der Bestelldetailansicht |
| KPI-Vergleich | [#/kpi](https://fcou1005.github.io/liefo/#/kpi) | Benchmark aus dem letzten Push, Verlauf über die Commits |

Mehrere Tabs desselben Browsers bleiben synchron. Ein Tab rechnet (Web Lock), die anderen spiegeln über `BroadcastChannel`. Schließt der rechnende Tab, übernimmt ein anderer mit dem letzten Stand.

## Ergebnis

Benchmark mit Seed 42, 180 Sim-Minuten ab 11:00, Straßengraph Stuttgart, 69 Bestellungen, 11 Fahrer in der Mittagsspitze:

| KPI | naive | greedy | optimized | optimized vs naive |
|---|---:|---:|---:|---:|
| Ø Lieferzeit | 41,2 min | 40,5 min | **38,4 min** | −6,8 % |
| P90 Lieferzeit | 59,7 min | 56,1 min | **55,5 min** | −7,0 % |
| pünktlich | 57,4 % | 66,2 % | **67,6 %** | +17,8 % |
| Ø Essen wartet | 12,1 min | 9,5 min | **9,0 min** | −25,9 % |
| Ø Fahrer wartet am Restaurant | 4,8 min | 5,6 min | **1,6 min** | −67,3 % |
| Aufträge je Fahrerstunde | 1,72 | 1,69 | **1,80** | +4,7 % |
| km je Auftrag | 5,74 | **5,27** | 5,54 | −3,5 % |
| Bündelquote | 0 % | 26,5 % | 23,5 % | |

`optimized` liefert schneller, hält die Spitze kürzer und lässt Fahrer kaum noch am Restaurant warten. Bei den Kilometern liegt es nicht vorn. Die verzögerte Zuweisung schickt Fahrer erst los, wenn das Essen fast fertig ist, und der nächste freie Fahrer steht dann manchmal weiter weg. `greedy` bündelt ähnlich oft und fährt am wenigsten Leerkilometer.

Über vier Seeds gemittelt (`pnpm benchmark --seeds 42,7,3,11`) liegt `optimized` bei Ø 37,3 statt 40,2 min (−7,1 %), P90 53,0 statt 54,5 min, 65 statt 57 % pünktlich, 1,8 statt 5,0 min Fahrerwartezeit und 5,16 statt 5,27 km je Auftrag. Über 16 Seeds: 39,8 statt 42,5 min. Seit D-81 nehmen Ereignisse, Webhooks und Telemetrie ihre IDs nicht mehr aus der Folge der Bestellungen und Angebote. Änderungen an Webhooks oder Protokollen verschieben das Benchmark damit nicht mehr; die Umstellung hat die Zufallsziehungen der Fahrerantworten einmal neu gemischt (16 Seeds: Vorsprung von `optimized` 2,7 statt 3,4 min, Standardfehler je etwa 0,5 min). Die aktuellen Zahlen stehen nach jedem Push auf der [KPI-Seite](https://fcou1005.github.io/liefo/#/kpi).

## Architektur

```mermaid
flowchart LR
  subgraph Browser["Browser · Demo-Modus"]
    subgraph Leader["Leader-Tab (Web Lock)"]
      UI1["React-UI"] <-- "postMessage" --> W["Sim-Worker"]
      W --> E[("packages/engine<br/>Store · State Machines · Dispatch<br/>ETA · Routing · Simulator")]
    end
    subgraph Followers["weitere Tabs"]
      UI2["Fahrer-App · Restaurant<br/>Kasse · Tracking"]
    end
    Leader <-- "BroadcastChannel liefo-v1<br/>Snapshot · Deltas · Kommandos" --> Followers
  end
  POS["Mock-Kasse"] -- "OpenAPI-Vertrag<br/>Idempotency-Key" --> AD["In-Browser-Adapter"]
  AD --> E
  subgraph GH["GitHub"]
    GW["graph.yml<br/>Geofabrik → osmium → Graph"] --> REL[("Release graph-latest<br/>3,6 MB gzip")]
    DW["deploy.yml<br/>Tests · Build · Benchmark · Smoke"] --> PAGES["GitHub Pages /liefo/"]
    REL --> DW
  end
  PAGES -- "graph-stuttgart.bin.gz<br/>benchmark.json" --> W
  CLI["pnpm benchmark (Node)"] --> E
```

Die gesamte Fachlogik liegt in `packages/engine` (TypeScript, ohne DOM). Browser-Worker, Benchmark-CLI und später die Supabase-Edge-Function nutzen dasselbe Paket.

```
packages/engine       State Machines, API-Adapter, Dispatch, ETA, Routing, Simulator, KPIs
packages/graph-build  OSM (OPL) → Straßengraph-Binärdatei, läuft in .github/workflows/graph.yml
packages/benchmark    pnpm benchmark → Tabelle, benchmark.csv, benchmark.json, Verlauf
apps/web              React + Vite, Simulation im Web Worker, MapLibre (OpenFreeMap), PWA
api/openapi.yaml      API-Vertrag Restaurant → Logistikfirma
```

## Lokal starten

Voraussetzung: Node 22 und pnpm 10.

```bash
pnpm i
pnpm dev            # http://localhost:5173/liefo/
pnpm graph:fetch    # optional: Straßengraph aus dem Release laden, sonst Luftlinie × 1,35
pnpm test           # vitest: Engine, Graph-Build, Benchmark, Live-Sync, Edge Function
pnpm typecheck
pnpm build && pnpm e2e   # Playwright-Smoke gegen vite preview unter /liefo/
pnpm benchmark --seed 42 --minutes 180 --strategy naive,greedy,optimized
```

`pnpm benchmark` gibt eine Tabelle aus und schreibt `benchmark.json` und `benchmark.csv` (Ziel mit `--out <dir>`, mehrere Seeds mit `--seeds 42,7,3`).

## Live-Modus (M7)

Im Live-Modus rechnet die Dispatcher-Konsole weiter im Browser, mit derselben, unveränderten Engine. Eine Supabase Edge Function nimmt die Bestell-API und die Aktionen der Fahrer-Handys an, legt sie in eine Warteschlange und wartet auf die Antwort der Konsole. Die Konsole schreibt ihren Zustand in Postgres, die Function verschickt daraus Webhooks und Web Push (Ablauf in [PLAN.md §12](PLAN.md#12-live-modus-m7), Entscheidungen D-34 bis D-875). Ist keine Konsole offen, rechnet die Edge Function `liefo-tick` für echte Bestellungen weiter (D-105).

| | |
|---|---|
| Konsole | [#/dispatch?live=1](https://fcou1005.github.io/liefo/#/dispatch?live=1), Reiter „Live“ |
| Fahrer-Handy | [#/driver?live=1](https://fcou1005.github.io/liefo/#/driver?live=1), PIN 1001–1018, „Benachrichtigungen aktivieren“ (iPhone: erst zum Home-Bildschirm hinzufügen) |
| Bestell-API | `https://ypzqwdewnzuebpzjokcz.supabase.co/functions/v1/liefo/api/v1/orders`, Vertrag wie [/api/](https://fcou1005.github.io/liefo/api/). Die API-Keys erzeugt jede Live-Sitzung neu, die Demo-Keys gelten nicht |
| Zugang | Konsolen-Token aus [#/admin/keys](https://fcou1005.github.io/liefo/#/admin/keys), er bleibt im Browser. In Supabase steht nur sein Hash. Die VAPID-Schlüssel erzeugt die Function selbst im Vault (D-40) |

Deploy der Functions `liefo` und `liefo-tick`: Der Einstieg ist eine Zeile, die `supabase/functions/liefo/index.ts` bzw. `tick.ts` von raw.githubusercontent.com mit fester Commit-ID importiert; Supabase bündelt den Stand dieses Commits (D-105). `pnpm build` erzeugt dafür `supabase/functions/liefo/server-console.js`, CI bricht ab, wenn die eingecheckte Datei veraltet ist.

Einrichtung, einmalig für den ersten Browser: auf `#/admin/keys` einen Token erzeugen, den angezeigten Hash in `console_tokens` eintragen lassen, dann in der Konsole „Live starten“. Jeden weiteren Browser koppelt eine laufende Konsole mit einem 6-stelligen Einmal-Code (D-70). Der Workflow `keepalive.yml` liest alle 3 Tage, damit das Free-Projekt nicht pausiert.

Im Reiter „Live“ liegen Testwerkzeuge: ein Lastgenerator, der echte Bestellungen über die API schickt (Presets leicht bis Dauerlast), „+10 Fahrer“ (bis 100 Fahrer insgesamt) und je Handy-Fahrer „Fahrt beenden“, „Essen fertig“ und „Zustellung bestätigen“. Am Stopp meldet die App nach 10 s selbst „angekommen“ (D-42). Ruft ein Handy 10 min nicht an, fährt die Simulation seinen Fahrer weiter, bis das Handy zurück ist (D-65); im Funkloch puffert die App Abholen und Zustellen und sendet nach (D-66).

Grenzen: Ohne Browser-Konsole rechnet die Server-Konsole nur für echte Bestellungen, simulierte pausieren (D-105). Die Fahrerbewegung bleibt simuliert, außer bei Fahrern mit Handy-GPS.

## Wie der Dispatch funktioniert

Alle drei Strategien bekommen denselben Kontext (offene Bestellungen, freie und fahrende Fahrer, Router, Konfiguration). Sie liefern Angebote, die ein gemeinsamer Angebotsmanager verschickt: 45 s Countdown, bei Ablehnung oder Timeout zum nächsten Kandidaten, Ablehnungen gehen als Malus in künftige Kosten ein.

- **naive:** Jede angenommene Bestellung geht sofort an den nächsten freien Fahrer (Luftlinie), ohne Bündelung.
- **greedy:** Bestellungen der Reihe nach an den freien Fahrer mit der kürzesten Fahrzeit auf dem Straßengraphen. Wartet eine zweite Bestellung desselben Restaurants mit ähnlicher Fertigzeit, fährt sie mit.
- **optimized:** Alle 15 Sim-Sekunden ein Takt über alle offenen Bestellungen und Fahrer zugleich (Rolling Horizon):
  1. **Verzögerte Zuweisung.** Eine Bestellung kommt erst in die Planung, wenn die Fahrzeit des besten Fahrers zum Restaurant die restliche Zubereitungszeit (minus 3 min Toleranz) erreicht. Der Fahrer soll ankommen, wenn das Essen fertig ist.
  2. **Bündel.** Paare (bis Tripel) aus dem gleichen oder einem ≤ 400 m entfernten Restaurant, mit Fertigzeiten ≤ 5 min auseinander, ≤ 8 min Umweg je Bestellung und passender Kapazität. Ein Bündel entsteht nur, wenn es gegenüber Einzelfahrten Kosten spart. Bei Fahrermangel zählt der vermiedene Wartezuschlag mit.
  3. **Einfügen in laufende Touren.** Eine neue Bestellung darf beim Besuch desselben oder eines nahen Restaurants mitgenommen werden, solange bereits angenommene Bestellungen höchstens 3 min später ankommen.
  4. **Kostenmatrix.** Zeilen sind die Aufträge (einzeln oder gebündelt), Spalten die freien Fahrer, die fahrenden Fahrer (für das Einfügen) und je Auftrag eine Spalte „nicht jetzt“. Die Kosten setzen sich zusammen aus Lieferzeit, quadratischer Verspätung, Essenswartezeit, Fahrerwartezeit, Leerkilometern, Fairness und Ablehnungs-Malus. Die Gewichte lassen sich im Tab „Regeln“ ändern. „Nicht jetzt“ kostet so viel wie das Aufschieben, damit verspätete Bestellungen Vorrang bekommen. Gelöst wird mit einem eigenen Hungarian-Algorithmus.
  5. **Stoppreihenfolge.** Bis 6 Stopps Brute Force über alle Reihenfolgen mit Abholung vor Zustellung, darüber Einfüge-Heuristik und Local Search (Relocate, 2-opt).
  6. **Harte Grenzen.** Lieferzeit ≤ 50 min, Essen wartet ≤ 10 min, Kapazität, Bündelgröße, Umweg und Schichtende. Kann kein freier Fahrer Lieferzeit oder Essenswartezeit einhalten, wird die Überschreitung zur steilen Strafe statt zum Ausschluss, weil Warten die Lieferung nur später macht.

Jede Entscheidung landet mit Kandidaten, Kostenaufschlüsselung und Grund im Log. Die Dispatcher-Konsole zeigt es pro Bestellung unter „Warum dieser Fahrer?“.

**Routing:** Der Workflow `graph.yml` schneidet den Geofabrik-Extract Regierungsbezirk Stuttgart auf das Stadtgebiet zu und baut daraus einen Graphen mit 127.812 Knoten und 160.664 Kanten (3,6 MB gzip). Die Seite liefert ihn same-origin aus. Fahrzeiten kommen aus einem Rückwärts-Dijkstra je Ziel mit Cache, die Geometrie jeder Etappe aus A\*. Fahrrad, E-Bike und Auto haben eigene Geschwindigkeiten je Straßentyp, Autos zusätzlich einen Berufsverkehrsfaktor.

**ETA:** Zubereitungszeit aus gleitendem Mittel und Streuung je Restaurant, Fahrzeit aus dem Graphen, 3 min Übergabe bei der Abholung und 2 min bei der Zustellung. Das Kundenfenster (z. B. 19:42–19:50) wird laufend neu berechnet. Die Abweichung von der ersten Zusage ist ein KPI.

**Zustellung:** Übergabe mit dem 4-stelligen Code des Kunden, nach 5 Fehlversuchen gesperrt. Kontaktlose Bestellungen (`dropoff: leave_at_door`) stellt der Fahrer ab und macht ein Foto. Öffnet bei normaler Übergabe niemand, darf er nach 5 min Warten ebenfalls mit Foto abstellen. Das Foto sehen Kunde, Restaurant und Disposition (D-44, D-45).

**Lage und Missbrauch:** Der Reiter „Lage“ der Konsole zeigt die Auslastung (normal, hoch, Überlast) samt Empfehlung, wie viele Minuten Restaurants mehr zusagen sollen. Dazu kommen wartendes Essen, Bestellungen ohne Fahrer, gesperrte Codes, Kundenbeschwerden und auffällige Fotos. Jeder Fahrer hat einen erklärbaren Risiko-Score aus diesen Signalen. Beim Abholen bestätigt der Fahrer die Bon-Nummer, beim Kunden gibt es Code oder Foto. Auf Wunsch zählt echtes GPS statt der simulierten Position (D-46 bis D-49).

**Fertigmeldung prüfen:** Meldet ein Restaurant „fertig“, bevor das Essen da ist, misst die Engine den Verzug bei jeder Übergabe und plant ihn ab 3 Abholungen ein. Fahrer können „Als fertig gemeldet, aber nichts da“ melden. Ab Ø 2,5 min Verzug oder 2 Meldungen wird das Restaurant geflaggt, im Dashboard sichtbar und per Webhook `order.ready_disputed` informiert (D-41).

## Stand

| Meilenstein | Status |
|---|---|
| M1 Grundgerüst: Monorepo, Pages-Deploy, State Machines, Bestell-API mit Idempotenz, Simulator im Worker, Dispatcher-Karte, `naive` | ✅ |
| M2 Routing: Graph-Build-Workflow, A\*/Dijkstra im Worker, Distanz-Cache, echte Geometrien | ✅ |
| M3 Matching und Timing: Kostenmatrix + Hungarian, verzögerte Zuweisung, nächstbester Kandidat, `greedy` | ✅ |
| M4 Bündelung, Einfügen in laufende Touren, Stoppreihenfolge | ✅ |
| M5 Fahrer-PWA, Restaurant-Dashboard mit Webhook-Log, Mock-Kasse, Kunden-Tracking, Tab-Sync | ✅ |
| M6 Benchmark-CLI, Benchmark im CI, KPI-Dashboard, README | ✅ |
| M7 Live-Modus: Supabase-Projekt, Migrationen mit RLS, Edge Function (Bestell-API, Webhooks, Fahrer, Tracking), Realtime, Web Push, Keep-alive | ✅ live, Stresstest 0 Fehler; Abnahme „Push aufs echte iPhone“ offen |
| Nach M7: Abgleich Fertigmeldung mit Flag, automatische Ankunft, Schnellspur für Antworten | ✅ |
| Nach M7: Foto als Zustellnachweis, Sperre gegen PIN- und Code-Raten | ✅ |
| Nach M7: Überlastschutz, Risiko-Score, Bon-Check, Bildvergleich, Kundenrückmeldung, GPS, Kunden-Push, Bereitschafts-Konsole, Puffer, Rechenzeit-Fix, echte Straßen | ✅ |
| Nach M7: Liefergebiet mit Liefergebühr, Fahrerpausen nach ArbZG, Hinweis und Kurznachrichten zwischen Kunde und Fahrer, ETA mit Warteschlange, Prognose und Schichtplan, Fahrer-Verdienst mit Trinkgeld, Tagesabrechnung als CSV, Offline-Puffer, Seiten einzeln laden | ✅ |
| Nach M7: Öffnungszeiten, Karte ohne WebGL, Browser koppeln, feste Keys, Tageswechsel mit Tagesbericht, Aufbewahrungsfristen, Restaurant-Pause, Kundenstorno, Alarm; Fahrerverteilung gemessen und aus | ✅ |
| Nach M7: Abendspitze mit 9 Fahrern, Webhooks pro Versuch signiert, eingebauter Empfänger ohne zweiten Function-Aufruf, Hinweis „Restaurant nimmt nicht an“ | ✅ |
| Nach M7: ETA-Webhooks gedrosselt, Benchmark unabhängig von Protokollen, Storno nach 10 min ohne Annahme, Prognose mit gemessener Kapazität, Tagesbericht je Stunde, Warnung im Stresstest, Sync alle 5 s, OSM-Kacheln als Ersatzkarte, Tagesabschluss räumt Reste ab, Bildschirm bleibt wach | ✅ |
| Nach M7: Manuell zuweisen auch in laufende Touren, Fahrer je Bestellung sperren, Verlauf über die Tage, Code-Beispiele für die Kasse | ✅ |
| Nach M7: Neuladen und Bereitschaft setzen den Tag fort oder beginnen den neuen, statt auszugehen oder zu löschen | ✅ |
| Nach M7: Restaurant-Tablet, Offline-Alarm aufs Handy, Springer bei Überlast, Fahrer im Tagesbericht | ✅ |
| Nach M7: Function-Aufrufe auf ein Drittel gesenkt (Free-Plan), Realtime baut sich selbst wieder auf, Tablet liest aus der Datenbank | ✅ |
| Nach M7: Nachtruhe, Tablet per Realtime geweckt, QR-Codes für Handys und Tablets, Fahrer über 7 Tage, robuster Alarm | ✅ |
| Nach M7: Server-Konsole in Supabase, wenn kein Browser rechnet | ✅ |
| Nach M7: Selbsttest am Morgen, Küchenbon am Tablet, Wochenbericht aufs Handy, Verlauf der Server-Läufe | ✅ |
| Nach M7: Auslastung und „Heute“ am Tablet, Testbon, Webhook-Test, Verfügbarkeit pro Tag | ✅ |
| Nach M7: Überlast-Alarm, Verfügbarkeit als Leiste, Tagesabschluss am Tablet | ✅ |

Architektur, Datenmodell und Meilensteine: [PLAN.md](PLAN.md). Annahmen und verworfene Alternativen: [DECISIONS.md](DECISIONS.md).

Kartendaten © OpenStreetMap-Mitwirkende (ODbL), Kacheln von OpenFreeMap.
