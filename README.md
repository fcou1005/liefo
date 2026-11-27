# Liefo

Prototyp einer Liefer-Dispatch-Plattform nach dem Prinzip von Uber Eats, Wolt und Lieferando: Restaurants geben Bestellungen per API an eine Logistikfirma, ein Dispatch-Dienst bündelt sie und verteilt sie an Fahrer, Kunden verfolgen die Lieferung live. Ein Simulator spielt Restaurants, Fahrer und Kunden in Stuttgart.

**Demo:** https://fcou1005.github.io/liefo/ · **Dispatcher-Konsole:** https://fcou1005.github.io/liefo/#/dispatch · **API-Doku:** https://fcou1005.github.io/liefo/api/

Alles läuft im Browser, ohne Backend. Restaurants, Fahrer und Kunden sind fiktiv.

| Ansicht | Link | Hinweis |
|---|---|---|
| Dispatcher-Konsole | [#/dispatch](https://fcou1005.github.io/liefo/#/dispatch) | Karte, KPIs, Strategie, Zeitraffer, Regeln, „Warum dieser Fahrer?“, manuelles Umzuweisen |
| Fahrer-App (PWA) | [#/driver](https://fcou1005.github.io/liefo/#/driver) | Demo-PINs 1001–1015, Angebot mit 45-s-Countdown, Ton + Vibration |
| Restaurant-Dashboard | [#/restaurant/rst_burgerwerk](https://fcou1005.github.io/liefo/#/restaurant/rst_burgerwerk) | „Küche selbst bedienen“ schaltet den Simulator für dieses Restaurant ab |
| Mock-Kasse | [#/pos](https://fcou1005.github.io/liefo/#/pos) | Bestellung über den API-Vertrag, Idempotenz zum Ausprobieren |
| Kunden-Tracking | `#/t/<token>` | Link aus der Kasse oder der Bestelldetailansicht |

Mehrere Tabs desselben Browsers bleiben synchron: Ein Tab rechnet (Web Lock), die anderen spiegeln über `BroadcastChannel`. Schließt der rechnende Tab, übernimmt ein anderer mit dem letzten Stand.

## Lokal starten

```bash
pnpm i
pnpm dev          # http://localhost:5173/liefo/
pnpm test         # vitest (Engine)
pnpm e2e          # Playwright-Smoke gegen vite preview unter /liefo/ (vorher pnpm build)
pnpm graph:fetch  # Straßengraph aus dem Release graph-latest für pnpm dev laden (optional)
```

Node 22 und pnpm 10 sind vorausgesetzt.

## Stand

| Meilenstein | Status |
|---|---|
| M1 Grundgerüst: Monorepo, Pages-Deploy, State Machines, Bestell-API mit Idempotenz, Simulator im Worker, Dispatcher-Karte, Strategie `naive` | ✅ |
| M2 Routing auf dem Straßengraph (Graph-Build-Workflow, A\*/Dijkstra im Worker, Distanz-Cache) | ✅ |
| M3 Matching und Timing (Kostenmatrix + Hungarian, verzögerte Zuweisung, nächstbester Kandidat, greedy) | ✅ |
| M4 Bündelung, Einfügen in laufende Touren, Stoppreihenfolge (Brute Force ≤ 6, Einfügen + Relocate/2-opt) | ✅ |
| M5 Oberflächen: Fahrer-PWA, Restaurant-Dashboard mit Webhook-Log, Mock-Kasse, Kunden-Tracking, Tab-Sync | ✅ |
| M6 Benchmark und KPI-Dashboard | – |
| M7 Live-Modus mit Supabase | – |

Architektur, Datenmodell und Meilensteine: [PLAN.md](PLAN.md). Annahmen und verworfene Alternativen: [DECISIONS.md](DECISIONS.md).

## Struktur

```
packages/engine       Fachlogik ohne DOM: State Machines, API-Adapter, Dispatch, ETA, Routing, Simulator, KPIs
packages/graph-build  OSM (OPL) → Straßengraph-Binärdatei, läuft in .github/workflows/graph.yml
apps/web              React + Vite, Simulation im Web Worker, MapLibre-Karte (OpenFreeMap)
api/openapi.yaml      API-Vertrag Restaurant → Logistikfirma
```
