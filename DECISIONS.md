# Liefo – Entscheidungen und Annahmen

Format: **Entscheidung**, Begründung, verworfene Alternativen. Abweichungen vom Auftrag sind mit ⚠ markiert.

## Projekt und Betrieb

**D-01 Name und Repo.** Die App heißt vorerst Liefo, das Repo `fcou1005/liefo`, die Seite liegt unter `https://fcou1005.github.io/liefo/`. Der Vite-`base` wird im CI aus `GITHUB_REPOSITORY` abgeleitet (lokal `/liefo/`). Eine spätere Umbenennung ändert dann nur Repo-Name und Manifest-Texte.
Verworfen: `base` fest im Code, weil eine Umbenennung sonst Build, PWA-Scope und Tests bricht.

**D-02 Arbeitsort und Push-Weg.** Mit Felix abgestimmt. Entwickelt, getestet und gebaut wird im Cloud-Arbeitsbereich der Claude-Sitzung (Node 22, pnpm 10, Playwright, osmium). Gepusht wird über die GitHub-Verbindung der Sitzung als `fcou1005`. Repo-Anlage und Repo-Einstellungen (Pages-Quelle „GitHub Actions“) laufen über Chrome auf dem Windows-Laptop, in dem `fcou1005` angemeldet ist.
Verworfen: Push aus der Linux-VM des Laptops, weil diese VM keine GitHub-Anmeldung hat und ein Token einzutippen nicht in Frage kommt.

**D-03 Tab-Synchronisation über einen Leader-Tab.** Ein Tab gewinnt per Web Locks API die Sperre `liefo-leader` und betreibt den Sim-Worker. Andere Tabs spiegeln Snapshot und Deltas über `BroadcastChannel` und schicken Kommandos zurück. Schließt der Leader, übernimmt ein Follower mit dem letzten Snapshot.
Verworfen: jeder Tab simuliert selbst (Zustände laufen auseinander, sobald ein Mensch klickt); `SharedWorker` (auf mobilen Browsern uneinheitlich verfügbar, schwerer zu debuggen); `localStorage`-Events (synchron, Größenlimit, kein Kommandokanal).

**D-04 Ein Worker für Simulation, Dispatch und Routing.** Die Kostenmatrix braucht je Takt Hunderte Fahrzeitabfragen. Ein zweiter Worker nur für Routing würde jede davon über `postMessage` schicken.
Verworfen: getrennter Routing-Worker.

**D-05 ⚠ Graph wird über Pages ausgeliefert, nicht direkt aus dem Release.** Der Graph liegt als Asset im Release `graph-latest`, wie gefordert nicht im Repo. Downloads von Release-Assets liefern keine CORS-Header, deshalb kann der Browser sie nicht per `fetch` laden. `deploy.yml` lädt das Asset beim Build herunter und packt es ins Pages-Artefakt. Der Worker lädt es dann same-origin unter `/liefo/data/graph-stuttgart.bin.gz`.
Verworfen: Laden direkt vom Release (CORS); fremdes CDN (zusätzliches Konto); Commit ins Repo (vom Auftrag ausgeschlossen).

**D-06 Benchmark-Verlauf ohne Commits aus dem CI.** `deploy.yml` lädt `benchmark-history.json` von der Live-Seite, hängt den neuen Lauf an (Commit-SHA, Datum, KPIs je Strategie, höchstens 200 Einträge) und deployt die Datei mit. Fehlt sie (erster Lauf), beginnt der Verlauf neu.
Verworfen: CI committet die Historie ins Repo (Commit-Rauschen, Schleifengefahr bei Push-Triggern); eigener Daten-Branch (mehr Workflow-Logik); Actions-Artefakte (verfallen nach 90 Tagen).

## Engine

**D-07 Store als typisierte Maps.** `Map<id, Entity>` je Entitätstyp mit kleinen Repository-Funktionen. Jede Änderung wird je Takt in einer Änderungsliste gesammelt, daraus entstehen die Deltas für die Tabs. Snapshots entstehen per `structuredClone`.
Verworfen: Redux/Zustand in der Engine (Engine bleibt framework- und DOM-frei); SQLite-WASM (mehrere MB, im Demo-Modus kein Nutzen).

**D-08 Mandantenfähigkeit.** Jede Entität trägt `companyId`. In M7 filtert RLS auf `companyId`, und API-Keys sind an Restaurant und Firma gebunden. Der Demo-Modus hat genau eine Firma, `Liefo Logistik Stuttgart` (fiktiv).

**D-09 Zusätzliche Entitäten.** `assignments` (eigene State Machine je Bestellung), `dispatch_decisions` (Entscheidungslog), `logistics_companies`, `api_keys`, `idempotency_keys` und `webhook_deliveries`. Der Auftrag fordert diese Funktionen, die Mindestliste der Tabellen deckt sie aber nicht ab.

**D-10 Graph-Builder in TypeScript auf OPL-Basis.** `osmium` schneidet zu, filtert und exportiert als OPL (zeilenbasiertes Textformat). `packages/graph-build` liest OPL zeilenweise, ohne native Abhängigkeiten. Das Monorepo bleibt einsprachig.
Verworfen: pyosmium (zweite Sprache im Repo); npm-PBF-Parser (wenig gepflegt, langsamer als osmium); OSRM/GraphHopper-Vorverarbeitung (für Server gedacht, Ausgabedateien weit über 10 MB).

**D-11 Eigener Hungarian-Algorithmus.** Kuhn-Munkres mit Potentialen, O(n³), rechteckige Matrizen durch Auffüllen mit Dummy-Zeilen/-Spalten, unzulässige Paare mit großem M statt ∞. Die Implementierung ist klein, hält die Engine abhängigkeitsfrei und wird gegen Brute Force auf Zufallsmatrizen bis 7×7 getestet.
Verworfen: npm-Bibliothek, weil sie ohnehin denselben Gegentest bräuchte und in Node, Browser und Deno (Edge Function, M7) laufen muss.

**D-12 Zweistufig: erst Bündel wählen, dann zuweisen.** Der Hungarian-Algorithmus kann nicht verhindern, dass zwei gewählte Bündel dieselbe Bestellung enthalten. Stufe 1 wählt überschneidungsfreie Bündel nach Einsparung gegenüber Einzelfahrten: exakt per Aufzählung bei ≤ 12 Kandidaten, sonst greedy nach Einsparung absteigend. Stufe 2 löst Fahrer × Jobs mit Hungarian.
Verworfen: gemeinsames ganzzahliges Modell (kein MIP-Solver im Browser); alle Bündel als Spalten plus Konfliktreparatur (instabil, schwer im Log zu erklären); Blossom-Matching (Aufwand steht bei Pools von 10–30 Bestellungen in keinem Verhältnis).

**D-13 Verzögerte Zuweisung als Filter.** Ein Job kommt erst in die Matrix, wenn die Fahrzeit des besten Fahrers zum Restaurant plus Puffer die Restzubereitungszeit bis auf 2 min erreicht oder sein Zeitpuffer knapp wird. Der Grund steht im Entscheidungslog („wartet: Essen erst in 11 min fertig, bester Fahrer 4 min entfernt“).
Verworfen: „Später“-Dummyspalte mit Wartekosten in der Matrix, weil sie schwerer zu kalibrieren und zu erklären ist. Nachteil der Lösung: Der beste Fahrer kann in der Wartezeit vergeben werden. Das ist gewollt, der nächste Takt findet dann den nächstbesten.

**D-14 Auslegung von „nach Annahme nicht umplanen“ und „Einfügen in laufende Touren“.** Angenommene Bestellungen bleiben beim Fahrer und behalten ihre Reihenfolge untereinander. Eine neue Bestellung darf eingefügt werden, wenn danach alle Bestellungen der Tour die harten Grenzen einhalten und keine angenommene sich um mehr als 3 min (konfigurierbar) verspätet. Die Einfügung ist ein neues Angebot an diesen Fahrer. Lehnt er ab, bleibt seine Tour unverändert. Einem anderen Fahrer wird eine angenommene Bestellung nur bei Fahrerausfall oder Storno zugeteilt.

**D-15 Reproduzierbarkeit und faire Vergleiche.** PRNG `xoshiro128**` mit getrennten Strömen für Nachfrage, Zubereitung, Störungen und Kundenadressen. Fahrerablehnungen hängen deterministisch an `hash(seed, orderId, driverId, attempt)`. Damit sehen alle drei Strategien bei gleichem Seed dieselben Bestellungen, Zubereitungszeiten und Stornos. Unterschiede in den KPIs kommen nur aus der Strategie. IDs entstehen aus Zählern, nicht aus Zufall oder Uhrzeit.

**D-16 Menschlicher Fahrer im Demo-Modus.** Meldet sich jemand in `#/driver` als Fahrer X an, ist X ab dann „manuell“. Angebote, Statuswechsel und Zustellcode kommen aus der PWA. Die Bewegung entlang der Route bleibt simuliert, und an jedem Stopp hält der Fahrer an, bis der passende Button gedrückt ist. Beim Abmelden übernimmt der Simulator wieder.

**D-17 Fahrerpositionen nur in aktiver Schicht.** `driver_locations` wird nur geschrieben, solange eine Schicht `startedAt` und kein `endedAt` hat. Im Demo-Modus gibt es je Fahrer einen Ringpuffer der letzten 30 min. In M7 erzwingt eine RLS-Policy diese Regel. Die Aufbewahrungsdauer wird in M7 festgelegt.

**D-18 Zeit und Einheiten.** Sim-Zeit in Sekunden ab Mitternacht eines festen Sim-Tages (Europe/Berlin), Start 11:00. Distanzen in Metern, Geld in Cent, Koordinaten als `[lon, lat]` (GeoJSON-Reihenfolge).

**D-19 Fahrzeuge und Profile (Startwerte, im Benchmark nachjustierbar).**

| | Kapazität (S=1, M=2, L=3) | Faktor | Profil |
|---|---|---|---|
| Fahrrad | 4 | 1,0 | Rad |
| E-Bike | 6 | 1,2 | Rad |
| Auto | 12 | 1,0 | Auto, Tageszeitfaktor 1,3 von 7–9 und 16:30–18:30 Uhr |

Radprofil in km/h: Radweg 16, Wohn-/Nebenstraße 15, Hauptstraße 14, Fußweg/Fußgängerzone 5 (Schieben, außer bei `bicycle=yes|designated`). Autoprofil: trunk/primary 40, secondary 35, tertiary 30, residential 25, living_street 10. Autobahnen sind ausgeschlossen. Kraftfahrstraßen (`motorroad=yes`, z. B. B 14/B 27 im Tunnel) sind nur fürs Auto freigegeben, weil sie die Hauptachsen durch die Stadt bilden. Einbahnstraßen gelten für Räder nicht, wenn `oneway:bicycle=no` oder `cycleway=opposite*` gesetzt ist.

**D-26 Fahrzeiten per Rückwärts-Dijkstra je Ziel, Geometrie per A\*.** Ziele von Fahrzeitabfragen sind fast immer stabile Punkte: Restaurants, Kunden offener Bestellungen, Heimatpunkte der Fahrer. Startpunkte sind meist fahrende Fahrer. Deshalb rechnet der Router je Ziel einmal einen Rückwärts-Dijkstra über den ganzen Graphen und hält das Ergebnis in einem LRU-Cache (höchstens ~48 MB). Jede weitere Abfrage zu diesem Ziel ist dann ein Array-Zugriff. Der Tageszeitfaktor ist ein reiner Multiplikator und verändert den Cache nicht. Die Geometrie einer Etappe rechnet A\* einmal beim Losfahren. Die Meter in Fahrzeitabfragen sind eine Schätzung (Luftlinie × 1,35). Exakte Meter für die KPIs kommen aus den tatsächlich gefahrenen Etappen.
Verworfen: Vorwärts-Dijkstra je Fahrer (der Startknoten wechselt bei jeder Bewegung, der Cache würde nie treffen); Contraction Hierarchies (Vorverarbeitung und Dateigröße lohnen sich bei einer Stadt nicht).

**D-27 Fang auf den nächsten Knoten der größten Komponente.** Punkte werden auf den nächsten Graphknoten der größten zusammenhängenden Komponente des Profils gefangen. Ein Raster mit ~150 × 220 m großen Zellen dient als Index. Die Fangdistanz wird mit Profilgeschwindigkeit addiert. Bleibt ein Ziel unerreichbar (z. B. Einbahnfalle), gilt für diese Abfrage die Luftlinie × 1,35.

**D-28 Graph-Bau nur in GitHub Actions.** Geofabrik und osmium sind nur im Workflow nötig. Lokal lädt `pnpm graph:fetch` das fertige Release-Asset nach `apps/web/public/data/`. Die Builder-Logik ist mit einem synthetischen OSM-Ausschnitt getestet (Floyd-Warshall als Referenz).

## Oberfläche und Auslieferung

**D-20 Sprache.** Oberfläche und Dokumentation auf Deutsch, Code, Bezeichner und Commit-Nachrichten auf Englisch.

**D-21 Karte.** MapLibre GL mit dem OpenFreeMap-Stil „positron“ (hell und zurückhaltend, damit Fahrer, Routen und Bündel hervortreten). Kein API-Key.

**D-22 PWA.** `vite-plugin-pwa` mit `scope` und `start_url` unter `/liefo/`, Start auf `#/driver`. Im Demo-Modus kommt das Angebot als In-App-Alarm: Ton über Web Audio, Vibration über `navigator.vibrate`, wo vorhanden (iOS Safari kann nicht vibrieren). Web Push folgt in M7. Auf iOS funktioniert Push nur, wenn die PWA zum Home-Bildschirm hinzugefügt wurde.

**D-29 Eigener Hash-Router statt Router-Bibliothek.** Die Oberfläche braucht sechs Hash-Routen mit einem Parameter. Ein Router mit ~30 Zeilen (`useSyncExternalStore` auf `hashchange`) erfüllt die Anforderung von GitHub Pages (kein SPA-Fallback) ohne Abhängigkeit.

**D-23 Tests und Typprüfung.** vitest für Engine und Benchmark, Playwright nur mit Chromium für den Smoke-Test, `tsc --noEmit` im CI. Kein ESLint im Prototyp, die strikte Typprüfung deckt das Wichtigste ab.

**D-24 Demo-Daten.** Restaurants, Fahrer und Kunden sind erfunden. Die Restaurant-Standorte liegen auf realen Plätzen in Mitte, West und Süd, sind aber keinem echten Betrieb zugeordnet. Telefonnummern werden synthetisch erzeugt. Demo-PINs und Demo-API-Keys stehen offen im Code und sind als Demo-Werte gekennzeichnet. Echte Secrets gibt es erst in M7, und zwar nur als GitHub- oder Supabase-Secrets.

**D-25 Harte Grenzen für Lieferzeit und Essenswartezeit, mit Notventil.** Kapazität, Bündelgröße, Umweg, Fertigzeit-Abstand und Schichtende sind strikt. Für die 50-min-Lieferzeit und die 10-min-Essenswartezeit gilt: Eine Option, die die Grenze einhält, gewinnt immer gegen eine, die sie reißt. Ist keine einhaltende Option frei, wird die Überschreitung zur quadratischen Strafe (5 je Minute²) statt zum Ausschluss, und das Entscheidungslog vermerkt das. Ursprünglich war ein 5-Minuten-Timer geplant. Der Benchmark hat gezeigt, dass Aufträge dabei liegen bleiben, während ein Fahrer frei ist, und das Essen dann bis zu 48 min wartet. Der Timer (`relaxAfterMin`) bleibt als zusätzliche Sicherung. Überschreitungen zählt der KPI „Grenzverletzungen“.

**D-30 „Nicht jetzt“ kostet so viel wie das Aufschieben.** Jeder Auftrag bekommt in der Matrix eine eigene „nicht jetzt“-Spalte. Ihre Kosten sind die teuerste zulässige Option plus der Zuwachs an Lieferminuten und quadratischer Verspätung, den 10 min Aufschub bringen. Ohne diesen Zuschlag ließ die Kostenminimierung bei Fahrermangel genau die verspäteten (teuersten) Aufträge liegen. P90 war dadurch schlechter als bei naive.

**D-31 Fertigzeit-Abstand im Bündel ab jetzt gemessen.** „Fertigzeiten höchstens 5 min auseinander“ wird als |max(fertig_A, jetzt) − max(fertig_B, jetzt)| gelesen. Zwei Bestellungen, deren Essen beide schon wartet, dürfen zusammen fahren, egal wann sie jeweils fertig wurden. Sonst verhindert die Regel genau in der Spitze die Bündel, die Kapazität freimachen.

**D-32 Einfügen nur beim selben Restaurantbesuch.** Eine neue Bestellung darf nur direkt vor oder nach einer noch offenen Abholung im gleichen oder einem ≤ 400 m entfernten Restaurant eingefügt werden, die Zustellung danach an beliebiger Stelle. Die erste Fassung erlaubte jede Position. Die Abholung landete dann hinter mehreren Zustellungen, und das Essen wartete über eine Stunde (P90 bis 98 min).

**D-33 Kalibrierung von Nachfrage und Schichten.** Mittags sind 11 der 15 Fahrer im Dienst (6 bis 15 Uhr, 3 bis 16 Uhr, 2 Langschichten bis 20 Uhr), abends 6. Basisrate: 2,4 Bestellungen je Restaurant und Stunde × Popularität × Tagesprofil (Mittagsspitze 12:30, ×1,95; kleinere Abendspitze 19:15, ×1,45). So ist die Mittagsspitze knapp, aber nicht hoffnungslos überlastet, und Strategieunterschiede werden sichtbar. Bei Überlast liefern alle Strategien gleich schlecht, bei Unterlast liefern alle gleich gut. Startgewichte nach Benchmark über vier Seeds: Leer-km 3, Fairness 0,3, Toleranz der verzögerten Zuweisung 3 min.

## Für M7 vorgemerkt

- Den Dispatch-Takt aus der Dispatcher-Konsole in eine Supabase Edge Function mit `pg_cron` verschieben. Dann rechnet der Takt auch ohne offenen Browser.
- Für Supabase ist ein Konnektor in Claude verfügbar. Ein Projekt wird erst nach Felix' OK angelegt.
