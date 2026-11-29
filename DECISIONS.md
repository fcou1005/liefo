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

## Live-Modus (M7)

**D-34 Tabellen mit `jsonb` und generierten Spalten.** Jede Engine-Tabelle (PLAN.md §2) hat in Postgres eine Tabelle `id text, company_id text, data jsonb, updated_at`. Felder, nach denen die Function sucht, sind generierte Spalten mit Index (`orders.tracking_token`, `drivers.pin`, `offers.driver_id` …). So bleibt der Store der Engine das Schema, und die Datenbank braucht keine zweite Abbildung jedes Felds.
Verworfen: vollständig normalisierte Spalten. Das verdoppelt das Modell, und jede Engine-Änderung bräuchte eine Migration.

**D-35 Die Konsole bleibt einziger Schreiber.** Wie im Auftrag vorgesehen, rechnet der Dispatch-Takt in der geöffneten Dispatcher-Konsole mit der unveränderten Engine. Bestell-API und Fahreraktionen schreibt die Edge Function in `rpc_queue` und wartet bis zu 8 s auf die Antwort. Die Konsole holt die Einträge ab, führt sie aus und schreibt Antwort und Store-Änderungen zurück (alle 2 s, bei Antworten sofort). Realtime Broadcast dient nur als inhaltsloser Weckruf (öffentliche Topics, deshalb keine Daten im Payload). Polling bleibt als Rückfallebene. Die Schleife hängt an den 250-ms-Nachrichten des Workers statt an Timern im Haupt-Thread, weil Chrome Timer in Hintergrund-Tabs auf einmal pro Minute drosselt. Eine zweite Konsole wird mit 409 abgewiesen, bis sie ausdrücklich übernimmt.
Verworfen: Konsole und Function schreiben beide. Zwei Schreiber auf denselben Zustandsautomaten bräuchten Sperren oder Konfliktauflösung.

**D-36 Schlüssel, Secrets und RLS.** Im Frontend steht nur der Publishable Key. Alle Tabellen haben RLS ohne Policy, den Browser-Rollen sind die Rechte entzogen. Lesbar ist nur `keepalive`. Die Function arbeitet mit der Service Role. Wie Konsolen-Token und VAPID-Schlüssel ohne Eintippen entstehen, beschreibt D-40. Pro Live-Sitzung erzeugt die Konsole neue API-Keys und Webhook-Secrets je Restaurant. Gespeichert wird nur der SHA-256 des Keys, die Demo-Keys gelten live nicht. Die Function authentifiziert den Key und reicht den Aufruf mit dem internen Schlüssel des Restaurants an die Engine. Dadurch bleiben die simulierten Restaurants funktionsfähig. Fahrer-Sitzungen sind Zufalls-Token, gespeichert als Hash.
Die Engine bleibt unverändert. Der Live-Modus richtet nur die eine Instanz um: Uhr auf Mitternacht des Live-Tags (Europe/Berlin), Tracking-Tokens und Zustell-Codes aus `crypto.getRandomValues` statt aus dem Seed, Webhook-Transport über die Function (`apps/web/src/live/engine.ts`).
⚠ Die 15 Demo-PINs (1001–1015) stehen offen im Repo. Das reicht für den Prototyp. Für echte Fahrer braucht es eigene PINs oder Logins und eine Sperre nach Fehlversuchen.

**D-37 Echte Webhooks.** Die Function stellt per HTTPS mit `X-Liefo-Signature`, `X-Liefo-Event` und `X-Liefo-Delivery` zu, mit 5 s Timeout und ohne Redirects. Der Webhook-Transport der Engine meldet „102 unterwegs“, die Konsole setzt den echten Statuscode nach. Fehlversuche wiederholt die Engine nach dem bestehenden Plan (10 s, 1 min, 5 min, 30 min). Standardziel jedes Restaurants ist ein eingebauter Empfänger (`/sink/<restaurant>`). Er prüft die Signatur mit dem Restaurant-Secret und zeigt die Eingänge in der Konsole. Die Wiederholungen laufen nur, solange die Konsole offen ist.

**D-38 Web Push ohne Bibliothek.** VAPID (RFC 8292) und aes128gcm (RFC 8291) sind in ~120 Zeilen mit WebCrypto umgesetzt. Ein Test verschlüsselt eine Nachricht und entschlüsselt sie mit dem Browser-Schlüssel wieder. Neue Angebote an angemeldete Handy-Fahrer gehen genau einmal raus (`push_sent`). Auf dem iPhone kommt Push nur in der zum Home-Bildschirm hinzugefügten App an.
Verworfen: `npm:web-push`. Es hängt an Node-Krypto-APIs, deren Verhalten in der Edge-Runtime ungewiss ist.

**D-39 Grenzen des Prototyps.** Ist die Konsole zu, antwortet die API mit 503, und Webhook-Wiederholungen ruhen. Am selben Tag setzt die Konsole eine Sitzung fort, wenn der letzte Stand höchstens 30 min alt ist, sonst beginnt sie neu. Die Fahrerbewegung bleibt simuliert, GPS der Handys wird nicht verwendet (D-16). Bei offener Konsole entstehen rund 2.000 Function-Aufrufe pro Stunde. Das Free-Kontingent (500.000 im Monat) reicht für etwa 250 Stunden.

**D-40 Secrets ohne Eintippen.** ⚠ Abweichung vom Auftrag („VAPID-Private-Key nur als Secrets“), mit Felix abgestimmt. Supabase hatte das Eintragen von Edge-Function-Secrets über den Konnektor pausiert. Claude darf Tokens und Schlüssel nicht selbst in Formulare tippen, und Felix sollte nichts kopieren müssen. Deshalb:
- **Konsolen-Token:** entsteht auf `#/admin/keys` im Browser der Konsole und bleibt dort gespeichert, angezeigt wird er nie. In der Tabelle `console_tokens` steht nur sein SHA-256. Den Hash trägt ein, wer Zugang zum Supabase-Projekt hat (SQL-Editor oder Claude über den Konnektor), nicht über HTTP. Mehrere Browser bekommen mehrere Hashes, Sperren heißt Zeile löschen.
- **VAPID-Schlüssel:** Die Function erzeugt das Paar beim ersten Bedarf selbst und legt es im Supabase Vault ab, verschlüsselt in der Datenbank. Lesen und Schreiben geht nur über zwei `security definer`-Funktionen, die allein die Service Role ausführen darf. Der private Schlüssel ist damit kein Edge-Function-Secret, aber ein Vault-Secret. Weder Felix noch Claude haben ihn je gesehen.
- Gesetzte Edge-Function-Secrets (`DISPATCH_TOKEN`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`) haben weiter Vorrang.
Verworfen: Token beim ersten Aufruf automatisch übernehmen („wer zuerst kommt“). Im Zeitfenster bis zur ersten Konsole könnte ihn jeder belegen.

**D-41 Abgleich „fertig gemeldet“ gegen Übergabe (Readiness Trust).** Neue Engine-Fähigkeit nach M7, Demo und Live nutzen sie gleich. Ein Restaurant kann „fertig“ früher drücken, damit der Fahrer schon dasteht. Das kostet Fahrerzeit und verschiebt die Planung. Die Engine misst deshalb bei jeder Abholung den Verzug: Übergabe minus max(gemeldet fertig, Ankunft des Fahrers) minus normale Übergabezeit. Lücken unter 30 s gelten als Rauschen. Je Restaurant entsteht ein gleitendes Mittel (α = 0,3).
- **Planung:** Ab 3 Abholungen addiert `expectedReadyAt` den gelernten Verzug zur gemeldeten oder geplanten Fertigzeit. Der Fahrer wird damit später losgeschickt, statt am Tresen zu warten. Wer ehrlich meldet, hat Verzug 0, der Benchmark (Seed 42) bleibt unverändert.
- **Meldung vom Fahrer:** In der Fahrer-App „Als fertig gemeldet, aber nichts da“. Gilt nur, wenn der Fahrer am Abholstopp angekommen ist und die Bestellung als fertig markiert ist. Die Order bekommt das Ereignis `not_ready_reported`, das Restaurant den Webhook `order.ready_disputed`.
- **Flag:** ab Ø Verzug ≥ 150 s nach mindestens 3 Abholungen oder nach 2 Fahrer-Meldungen. Restaurant-Dashboard, Bestellungen und der Tab „Regeln“ zeigen es. Zurückgenommen wird es nach 5 weiteren Abholungen mit Ø Verzug < 60 s.
- **Schutz gegen Manipulation:** Das Restaurant kann den Wert nicht selbst setzen, er entsteht nur aus Übergaben. Eine Fahrer-Meldung wirkt nur am Abholstopp. Erst zwei Meldungen flaggen, eine einzelne falsche Meldung reicht nicht. Die Planung folgt den gemessenen Übergaben, nicht den Meldungen.
- **Test im Simulator:** Im Tab „Regeln“ lässt sich ein Restaurant auf „3 min“ oder „6 min zu früh“ stellen. Simulierte Fahrer warten dann wirklich und melden nach 90 s Wartezeit.

**D-42 Automatische Ankunft.** Steht ein App-Fahrer 10 s lang höchstens 100 m vom nächsten Stopp entfernt und ist die Etappe zu Ende gefahren, setzt die Konsole „angekommen“ selbst. Abholung und Zustellung bestätigt weiter der Fahrer, die Zustellung mit Code. Die Position ist im Prototyp die simulierte (D-16, D-39). Mit echtem GPS der Handys greift dieselbe Regel, das ist der nächste Schritt.

**D-43 Schnellspur für Antworten.** Unter Last wartete eine API-Antwort, bis der laufende Zustands-Sync der Konsole fertig war. Die Konsole schickt Antworten auf Aufrufe aus `rpc_queue` jetzt sofort in einem eigenen kleinen Push. Der Zustand folgt im nächsten regulären Sync.

**D-44 Foto als Zustellnachweis.** Felix' Idee: Stellt der Fahrer das Essen ab, macht er ein Foto. Zwei Fälle:
- **Kontaktlos:** Der Kunde wählt beim Bestellen „an der Tür abstellen“ (`dropoff: leave_at_door` in der API, Häkchen in der Kasse). Statt Code gibt es ein Foto, die Tracking-Seite zeigt keinen Code.
- **Kunde nicht erreichbar:** Bei normaler Übergabe darf der Fahrer nach 5 min Warten an der Tür mit Foto abstellen. Die App zählt die Zeit herunter.

Die Engine nimmt das Foto nur an, wenn der Fahrer am Zustellstopp angekommen ist und höchstens 150 m von der Adresse entfernt steht. Ein Foto, dessen SHA-256 schon zu einer anderen Bestellung gehört, lehnt sie ab und vermerkt `photo_reused`. Die App verkleinert das Bild auf höchstens 1280 px, brennt Bestellnummer und Uhrzeit ein und bleibt unter 350 KB. Gespeichert wird in der Demo in IndexedDB, live im privaten Storage-Bucket `delivery-photos` unter `<Fahrer>/<sha256>.jpg`. Den Hash rechnet die Function aus den empfangenen Bytes, nicht das Handy. Lesen geht nur über kurzlebige signierte Links (10 min): für den Kunden über seinen Tracking-Token, für Restaurant und Disposition über den Konsolen-Token. Nach 7 Tagen werden Fotos gelöscht. Der Webhook `order.status_changed` mit `delivered` trägt `proof` (Art, Grund, Zeit), aber kein Bild.

**D-45 Raten von PIN und Übergabe-Code verhindern.** Bei der Durchsicht fielen drei Lücken auf:
- Eine Zustellung ohne Code ging durch, wenn das Handy den Code einfach wegließ. Jetzt brauchen Menschen immer den Code, nur simulierte Fahrer liefern ohne.
- Der 4-stellige Code ließ sich beliebig oft probieren. Nach 5 Fehlversuchen ist er gesperrt, dann bleibt nur der Foto-Nachweis nach der Wartezeit. Jeder Fehlversuch steht im Bestellverlauf, die Disposition sieht die Zahl.
- Die Fahrer-PIN (4 Ziffern, 60 Fahrer) war über `/driver/login` in Minuten zu erraten. Jetzt gilt: höchstens 5 falsche PINs je Adresse und 100 insgesamt in 15 min, danach 429. Fahrer-Sitzungen enden nach 7 Tagen.

**D-46 Überlastschutz.** Alle 30 s bewertet die Engine, ob die Flotte mitkommt. Gezählt werden Bestellungen ohne Fahrer, die in 15 min fertig sind, und die längste Zeit, die fertiges Essen schon auf einen Fahrer wartet.
- **Stufen:** „hoch“ ab 0,4 offenen Aufträgen je Fahrer im Dienst oder 6 min Wartezeit, „Überlast“ ab 1,0 oder 15 min, jeweils erst ab 3 Aufträgen. Nach oben geht es sofort, zurück erst nach zwei ruhigen Bewertungen.
- **Folgen:** Jede Antwort auf `POST /orders` und der neue Endpunkt `GET /api/v1/capacity` tragen `capacity` mit `extra_min` (hoch +10 min, Überlast mindestens +20 min). Das Restaurant-Dashboard zeigt einen Hinweis, die Konsole ein Abzeichen und den Reiter „Lage“ mit der geschätzten Zahl fehlender Fahrer. Neue Bestellungen werden nur abgelehnt (503 `capacity_exceeded`), wenn das im Reiter „Regeln“ eingeschaltet ist.
- Die Bewertung liest nur und legt nichts im Store an, deshalb bleibt der Benchmark unverändert.

**D-47 Risiko-Score je Fahrer, Bon-Check, Bildvergleich.**
- **Signale mit Gewicht:** falscher Code 1, Code gesperrt 3, Foto-Abstellung „Kunde nicht erreichbar“ 2, ähnliches Foto 4, gleiches Foto 6, Kunde meldet „nicht angekommen“ 6 bzw. „etwas fehlt“ 1, GPS-Sprung 3, „angekommen“ weit weg 2.
- **Bewertung:** Jedes Signal halbiert sich alle 24 h. Ab Score 8 wird der Fahrer markiert. Die Disposition sieht jedes Signal mit Uhrzeit im Reiter „Lage“. Mit „geprüft“ zählen die bisherigen Signale nicht mehr.
- **Bon-Check:** Beim Abholen tippt der Fahrer die letzten 3 Zeichen der Bestellnummer vom Bon. So nimmt er bei mehreren Bestellungen am selben Tresen die richtige Tüte. Simulierte Fahrer überspringen das.
- **Bildvergleich:** 64-Bit-Differenz-Hash des Fotos ohne die eingebrannte Beschriftung. Fotos mit höchstens 5 abweichenden Bits gelten als dieselbe Szene: Die Zustellung wird angenommen, zählt aber gegen den Fahrer. Live rechnet die Function den Hash aus den empfangenen Bytes (JPEG-Decoder `jpeg-js`), in der Demo der Browser.

**D-48 Kundenrückmeldung.** Nach der Zustellung kann der Kunde auf der Tracking-Seite einmal bewerten: alles gut, etwas fehlt, Essen kalt oder nicht angekommen. Das ist bis 24 h nach Zustellung möglich. Das Restaurant bekommt den Webhook `order.feedback` und die Summen im Dashboard. Die Disposition sieht negative Bewertungen im Reiter „Lage“, Hinweise auf den Fahrer gehen in seinen Risiko-Score. Live läuft die Bewertung über `POST /track/feedback` und die Konsole (Aufrufart `customer`).

**D-49 Echtes GPS der Handys.** Die Fahrer-App hat den Schalter „Echtes GPS verwenden“. Die Position geht alle 10 s oder nach 25 m an die Konsole.
- **Solange die letzte Position höchstens 60 s alt ist:** Der Fahrer steht auf der Karte dort, wo das Handy ist, und die Simulation bewegt ihn nicht. Die automatische Ankunft (D-42) nutzt nur den Abstand zum Ziel, plus die gemeldete Genauigkeit bis 50 m. „Angekommen“ mehr als 300 m vom Ziel entfernt wird abgelehnt.
- **Sprünge:** Ein Sprung über 500 m schneller als 45 m/s wird verworfen und zählt als Signal.
- Im Prototyp liegen alle Stopps in Stuttgart. Mit GPS aus Tübingen erreicht man sie nicht, die App weist darauf hin.

**D-50 Push an den Kunden.** Auf der Live-Tracking-Seite gibt es „Benachrichtigen, wenn der Fahrer kommt“, höchstens 5 Geräte je Bestellung. Die Konsole meldet der Function drei Momente: abgeholt, Fahrer an der Tür, zugestellt (bei Foto-Abstellung mit Hinweis aufs Foto). Danach werden die Abos gelöscht, spätestens nach 2 Tagen. Gespeichert ist das in der Tabelle `customer_push` (RLS, nur die Service Role).

**D-51 Bereitschafts-Konsole.** Ein zweiter Rechner kann im Reiter „Live“ auf „Bereitschaft“ gestellt werden. Er fragt alle 10 s den Status ab. Meldet die aktive Konsole 30 s lang nichts, übernimmt er mit dem gespeicherten Stand. Kommt die erste Konsole zurück, kann sie wieder übernehmen. Die Bereitschafts-Konsole wartet dann erneut.

**D-52 Warteschlange: fair und ohne Verlust.**
- **Ohne Konsole:** Ist keine Konsole offen, antwortet `POST /api/v1/orders` mit 202 `queued`, statt die Bestellung mit 503 abzulehnen. Die Konsole legt sie beim nächsten Start an, bis zu 6 h später. Das Restaurant erfährt die Bestell-ID per Webhook `order.created`, ein Wiederholungsversuch mit demselben Idempotency-Key liefert sie dann direkt.
- **Fairness:** Ein Restaurant darf höchstens 15 offene Aufrufe haben, damit es die Warteschlange nicht für alle füllt. Insgesamt sind 80 erlaubt.

**D-53 Rechenzeit unter Rückstau, Server-Takt geprüft.**
- **Rechenzeit:** Ab rund 60 offenen Bestellungen verbrauchte die Disposition 3–12 s CPU je simulierter Minute. 95 % davon waren wiederholte Dijkstra-Läufe, weil der Cache nur 47 Ziel-Bäume hielt und bei vielen Kundenadressen ständig verdrängte. Jetzt gibt es einen LRU-Cache für Zeiten zwischen zwei Knoten (250.000 Paare) und ein Budget von 128 MB für Bäume. Ergebnis: 30–110 ms je simulierter Minute statt mehrerer Sekunden, mit identischen Zahlen, der Benchmark bleibt gleich. Das erklärt auch die Sync-Spitzen bis 9 s im Stresstest.
- **Server-Takt (Rechnen ohne Konsole in der Edge Function), geprüft und zurückgestellt.** Die CPU-Grenze von 2 s je Aufruf würde nach dem Cache-Fix reichen, ein 15-s-Takt kostet 10–50 ms. Es scheitert aber an zwei anderen Stellen:
  - Die Engine müsste als Bundle (rund 150 KB) in die Function. Über den Konnektor geht das nur inline bei jedem Deploy, die CLI braucht einen Supabase-Access-Token.
  - Im Free-Plan lebt eine Function-Instanz höchstens 150 s. Danach muss der ganze Zustand neu aus der Datenbank geladen werden, und das frisst das Egress-Kontingent von 5 GB im Monat in wenigen Tagen.
  Stattdessen gibt es Puffer (D-52) und Bereitschafts-Konsole (D-51).

**D-54 Testkunden an echten Orten.** Kasse und Lastgenerator setzten Kunden auf Zufallspunkte, die im Wald oder im Weinberg landen konnten. Jetzt liegen alle erfundenen Kunden auf benannten Wohnstraßen des Straßengraphen (Kennzeichen `address`), 300–3000 m vom Restaurant, mit echtem Straßennamen und passender Postleitzahl. Die Simulation selbst tat das schon. Namen und Hausnummern bleiben erfunden, echte Personendaten kommen nicht vor.

**D-55 Nicht endlos am Tresen warten.** Felix fand rund 30 von 60 Fahrern, die seit Stunden an Restaurants warteten. Die Lasttest-Bestellungen dort wurden nie „fertig“ gemeldet, weil die Fertig-Timer des Lastgenerators beim Neuladen der Konsole verloren gingen. Dahinter lagen zwei Fehler:
- **Lastgenerator:** Seine „Küche“ arbeitet jetzt ohne Timer. Jede Sekunde nimmt er alle `LOAD-`-Bestellungen an und meldet sie fertig, deren Zeit laut Store gekommen ist. Das übersteht jedes Neuladen und läuft weiter, wenn der Lasttest selbst beendet ist.
- **Engine:** Ein Restaurant, das nie „fertig“ meldet, darf keinen Fahrer binden. Ein App-Fahrer darf 10 min nach der geplanten Fertigzeit „Nicht länger warten“ drücken, simulierte Fahrer geben nach 20 min auf. In beiden Fällen wartet jeder mindestens 5 min am Tresen. Die Bestellung fällt aus der Tour, das Restaurant bekommt den Webhook `order.pickup_abandoned`. Einen neuen Fahrer gibt es erst, wenn die Bestellung fertig gemeldet ist (`holdUntilReady`), sonst stünde der nächste genauso da. Der Reiter „Lage“ zeigt Bestellungen, die 15 min über Plan nicht fertig sind. Der Benchmark bleibt unverändert.

**D-56 Kunden-Hinweis bei hoher Auslastung, Testgrenze 100 Fahrer.**
- **Hinweis:** Die Sendungsverfolgung zeigt bei Auslastung „hoch“ oder „Überlast“ einen gelben Hinweis, dass die Lieferung bis zu N min später kommen kann als angezeigt. N ist derselbe Zuschlag, den Restaurants in `capacity.extra_min` bekommen. Der Hinweis erscheint nur, solange kein Fahrer zugeteilt ist. Die angezeigte Zeit rechnet bis dahin mit einem freien Fahrer und ist unter Last zu früh. Mit Fahrer kommt sie aus der echten Tour. Im Live-Modus schickt die Konsole Stufe und Zuschlag mit jedem Sync, `/track` und `/driver/state` geben sie als `capacity` zurück. Läuft keine Konsole, ist `capacity` leer und der Hinweis aus.
- **Testgrenze:** Die Grenze für Testfahrer stand auf 60. Bei genau 60 Fahrern meldete „+10 Fahrer“ nur `max_drivers`, und der Button im Reiter „Lage“ tat ohne Rückmeldung nichts. Die Grenze liegt jetzt bei 100. Ein Fahrer belegt rund 2,4 KB in der Datenbank, die bei 42 MB von 500 MB steht. Beide Buttons zeigen den Stand („60 von 100“) und sagen in Worten, wenn die Grenze erreicht ist. Neue Testfahrer tragen einen Initial („Sara K.“), damit Namen sich nicht doppeln.

**D-57 Zustellung durch die Disposition bestätigen.** Jonas und Zeynep (App-Fahrer) standen 159 und 708 min beim Kunden, weil niemand den Übergabe-Code eingab. Die Disposition kann eine Übergabe jetzt abschließen, solange der Fahrer bei genau diesem Kunden steht: in den Bestelldetails („Kunde telefonisch erreicht“) und für Handy-Fahrer im Reiter „Live“. Das Ereignis trägt `actor: dispatcher`. Der Reiter „Lage“ warnt ab 10 min beim Kunden.

**D-58 Liefergebiet und Liefergebühr.** Bisher nahm die API jede Koordinate an, auch eine in München. Jetzt lehnt sie Kunden mit 422 `out_of_delivery_area` ab, wenn der geschätzte Straßenweg (Luftlinie × 1,35, wie der Fallback-Router, ohne Routensuche) das Liefergebiet des Restaurants übersteigt; Standard 6 km, je Restaurant `deliveryRadiusM`. Die simulierten Kunden liegen höchstens 3 km Luftlinie entfernt und bleiben darunter, der Benchmark ist unverändert. Liefergebühr (Demo): 2,90 € inklusive 2 km, danach 0,50 € je angefangenem km. Die Bestellung speichert `distanceM` und `deliveryFeeCents`, die API gibt `distance_m` und `delivery_fee_cents` zurück.

**D-59 Fahrerpausen nach Arbeitszeitgesetz.** Mehr als 6 h Arbeit verlangen 30 min Pause, mehr als 9 h 45 min (§4 ArbZG), in Blöcken ab 15 min. Maßstab ist die geplante Schichtlänge. 15 min vor 6 h am Stück erinnert die App, ab da bekommt der Fahrer keine neuen Aufträge, bis er die Pause nimmt. Pausen startet er selbst (15–60 min, nur ohne Tour); simulierte Fahrer nehmen die fällige Pause, sobald sie frei sind. Fahrer in Pause zählen nicht als frei. Der Reiter „Lage“ warnt bei mehr als 6 h ohne Pause. Der Benchmark erreicht in 3 h keine Pausengrenze und bleibt gleich.

**D-60 Lieferhinweis des Kunden.** Auf der Tracking-Seite ergänzt der Kunde bis zur Zustellung Klingel, Hinterhaus oder Etage (200 Zeichen, Steuerzeichen entfernt). Die Fahrer-App zeigt den Hinweis am Stopp und in der Stoppliste; live weckt die Änderung das Handy. Die Tracking-Seite zeigt außerdem Positionen, Liefergebühr und Summe (`/track` liefert die `order_items` mit).

**D-61 Kurznachrichten des Fahrers.** Vier feste Texte („Bin in etwa 2 Minuten da.“, „Ich stehe vor der Tür.“, „Ich finde die Klingel nicht …“, „Es dauert ein paar Minuten länger …“), ohne Telefonnummer und ohne Freitext, damit nichts Persönliches ausgetauscht wird. Höchstens 6 je Bestellung, 30 s Abstand. Sie stehen als Ereignis `msg_<key>` im Verlauf, erscheinen im Tracking und gehen live als Push an Kunden, die Benachrichtigungen eingeschaltet haben. Die Function kennt dieselben vier Texte, weil sie die Engine nicht mitbringt.

**D-62 ETA mit Warteschlange.** Für Bestellungen ohne Fahrer rechnete die Kunden-ETA immer mit dem nächsten freien Fahrer, unter Last war sie deshalb viel zu früh. Jetzt stellt sie die wartenden Bestellungen nach erwarteter Fertigzeit in eine Reihe: Die ersten bekommen die freien Fahrer, die übrigen den Fahrer, dessen Tour als nächstes endet, plus Anfahrt; reicht das nicht, kommt je Runde eine typische Tour (25 min) dazu. Die Reihe wird je Sim-Sekunde gecacht und bei neuen Bestellungen oder Zuweisungen neu gebaut (`Store.revision`). Über vier Seeds sinkt der ETA-Fehler bei `naive` von 10,5 auf 5,3 min (im Fenster 49 → 74 %), bei `optimized` von 8,5 auf 7,2 min (51 → 64 %). Die Disposition liest die ETA nicht, aber die Zahl der `eta.updated`-Webhooks ändert sich und damit die globale ID-Folge im Store; deshalb verschieben sich auch die übrigen Benchmark-Werte leicht, ohne dass sich an der Zuweisungslogik etwas geändert hat. Der gelbe Hinweis bei Überlast (D-56) sagt jetzt, dass die Wartezeit schon eingerechnet ist.

**D-63 Verdienst und Trinkgeld.** Demo-Tarif: 3,50 € je zugestellter Bestellung und 0,30 € je km der Schicht, dazu Trinkgeld. Die Fahrer-App und die Fahrerliste zeigen den Verdienst der laufenden Schicht. Nach der Zustellung kann der Kunde einmal 1, 2, 3 oder 5 € Trinkgeld geben; es fließt kein Geld, der Betrag erscheint nur beim Fahrer und in der Abrechnung.

**D-64 Prognose, Schichtplan und Tagesabrechnung.** Der Reiter „Lage“ zeigt für die nächsten 6 Stunden erwartete Bestellungen, nötige und geplante Fahrer und die Lücke. Grundlage ist das Tagesprofil der Nachfrage je Restaurant (die Erfahrung früherer Tage), skaliert mit dem Verhältnis heute zu Profil über die letzten 2 h (mit 5 Pseudo-Bestellungen als Dämpfung, 0,3–4×; unter 20 min Vorlauf Faktor 1). Nötige Fahrer = Bestellungen ÷ (Lieferungen je Fahrerstunde heute, sonst 1,8) ÷ 0,85 Auslastung. Die Tagesabrechnung je Restaurant (Bestellungen, Stornos, Warenwert, Liefergebühren, Trinkgeld, Ø Lieferzeit, Ø Fahrer am Tresen, verspätete Fertigmeldungen, Bewertungen) steht im Restaurant-Dashboard und als CSV mit Semikolon und Dezimalkomma; im Reiter „Lage“ gibt es die CSV für alle Restaurants.

**D-65 Stille Handys an die Simulation.** Ursache von „stuck“: Ein Handy-Fahrer bleibt manuell, auch wenn der Tab längst zu ist. Die Function vermerkt jetzt je Sitzung, wann das Handy zuletzt anrief (`driver_sessions.last_seen`, höchstens alle 30 s geschrieben), und gibt die Liste bei `/console/pull` mit. Ruft ein Handy 10 min nicht an, gibt die Konsole den Fahrer an die Simulation zurück; der Reiter „Live“ nennt ihn. Kommt das Handy wieder, übernimmt es den Fahrer selbst (`resume`).

**D-66 Offline-Puffer der Fahrer-App.** Ohne Netz oder bei geschlossener Konsole legt die App Ankunft, Abholung, Zustellung mit Code, „nichts da“, „nicht länger warten“, Pausen und die letzte GPS-Position in einen Puffer (localStorage, höchstens 20) und sendet sie in Reihenfolge nach, sobald das Netz zurück ist (alle 10 s und beim `online`-Ereignis). Angebote annehmen und Kurznachrichten werden nicht gepuffert, weil sie veralten. Ein nachgesendeter Schritt, der nicht mehr passt, wird verworfen und die App nennt den Grund.

**D-67 Seiten und Karte nachladen.** Alles lag in einer JS-Datei von 1,4 MB (403 KB komprimiert). Jetzt lädt jede Rolle ihre Seite nach, die Mini-Karte holt MapLibre erst nach dem ersten Bild. Vor der ersten Anzeige lädt die Fahrer-App rund 95 KB statt 403 KB (komprimiert), die Tracking-Seite rund 90 KB; MapLibre (285 KB) kommt danach. Kartenbeschriftungen dürfen um ihren Punkt wandern, damit sich benachbarte Restaurants nicht überdecken.

**D-68 Öffnungszeiten 11–23 Uhr.** Gefunden beim Live-Test um 22 Uhr: Die simulierten Restaurants nahmen bis 23 Uhr Bestellungen an, die letzten Schichten endeten aber um 22 Uhr, und eine Live-Sitzung, die vor 11 Uhr startete, bekam Bestellungen ohne einen einzigen geplanten Fahrer. Jetzt gilt eine Öffnungszeit (`SERVICE_HOURS`, 11–23 Uhr). Sim-Bestellungen kommen nur darin an, auch wenn die Sitzung früher startet. Die Abendschichten von Lea, Finn, Zeynep und Paul gehen bis 23:30, damit die letzten Bestellungen noch zugestellt werden. Die Prognose rechnet außerhalb der Öffnungszeit mit null Bestellungen statt mit dem Grundwert des Tagesprofils. Wartet fertiges Essen und ist kein Fahrer im Dienst, gilt das sofort als Überlast, auch unter der Mindestzahl von 3. Bestellungen über die echte API nimmt die Function weiterhin rund um die Uhr an. Das Benchmark (11–14 Uhr) bleibt unverändert.

**D-69 Karte ohne WebGL.** Felix nutzt Edge auf dem Mac mit abgeschalteter Grafikbeschleunigung, weil sonst über DisplayLink keine Videos laufen. Ohne Grafikbeschleunigung gibt es dort kein WebGL, MapLibre warf im Konstruktor einen Fehler, und die Konsole blieb weiß. Fehlt WebGL, zeichnen Konsole, Tracking und Fahrer-App ihre Karte jetzt mit Leaflet aus OpenStreetMap-Rasterkacheln (`tile.openstreetmap.org`, mit Namensnennung, ohne Konto). Fahrer, Routen, Kunden und Restaurants kommen aus denselben Daten (`ui/mapData.ts`) als SVG, das braucht keine GPU. Leaflet (45 KB komprimiert) wird nur in diesem Fall geladen, das Startpaket bleibt bei 85 KB. Lässt sich auch das nicht laden, steht dort ein Hinweis, und jede Seite fängt Abstürze ab, statt leer zu bleiben. Die Kachel-Nutzungsregeln von OpenStreetMap erlauben das für geringe Last wie hier; für echten Betrieb bräuchte es einen eigenen Kachelanbieter.

**D-70 Browser koppeln.** Jeder Browser brauchte bisher einen Token, dessen Hash jemand mit Supabase-Zugang eintragen musste. Am 29.11. schickte Felix einen Hash, der nicht zum Token im Konsolen-Tab passte. Jetzt erzeugt eine registrierte Konsole im Reiter „Live“ einen 6-stelligen Code, 10 Minuten gültig, einmal nutzbar, höchstens 5 offen. Der neue Browser erzeugt seinen Token selbst und schickt mit dem Code nur dessen SHA-256 an `/pair/claim`, gespeichert wird auch der Code nur als Hash. Falsche Codes zählen gegen dieselben Grenzen wie PIN-Fehler (D-45), 5 je Adresse und 100 insgesamt in 15 Minuten. Bei 6 Stellen, 10 Minuten und 5 Versuchen liegt die Trefferchance eines Angreifers bei 1 : 200.000 je Code und Adresse. Der Weg über `#/admin/keys` bleibt für den ersten Browser.

**D-71 Feste Keys und Restaurant-Einstellungen.** Jeder Live-Start erzeugte neue API-Keys und Webhook-Secrets, eine angebundene Kasse wäre damit jeden Tag ausgefallen. `api_keys` unterscheidet jetzt `session` (neu je Live-Tag, für Lastgenerator und Mock-Kasse) und `integration` (fest je Restaurant, erneuert nur auf Knopfdruck, der Key erscheint einmal). Ein neuer Tag übernimmt Webhook-URL, Webhook-Secret, Zusatzzeit und Liefergebiet aus dem Vortag. Restaurants setzen ihre Webhook-URL selbst über `PATCH /api/v1/restaurant` (nur https).

**D-72 Tageswechsel und Tagesbericht.** Eine Konsole, die über Nacht offen blieb, hing am nächsten Morgen noch am Vortag, ohne Schichten und ohne Bestellungen. Nach 4 Uhr schließt sie den Tag, sobald keine Bestellung mehr offen ist: Tagesbericht in `daily_reports`, dann ein frischer Tag. Startet die Konsole erst später, holt sie den Bericht des nicht abgeschlossenen Tages vor dem Neustart nach. Der Bericht enthält Summen und die Abrechnung je Restaurant, keine Namen, Adressen oder Tracking-Links; im Reiter „Live“ stehen die letzten 31 Tage mit CSV.

**D-73 Aufbewahrung.** Ein täglicher pg_cron-Job (`liefo_retention`, 3:30 UTC) räumt auch dann auf, wenn keine Konsole läuft: Warteschlange, Webhook-Eingang, Login-Versuche und Kopplungscodes nach 1 Tag, Push-Abos der Kunden und versendete Push nach 2 Tagen, Fahrer-Sitzungen nach 7 Tagen. Kundendaten älter als 30 Tage werden anonymisiert (Name, Telefon, Adresse, Notiz leer, Ort auf etwa 1 km gerundet, Lieferhinweis und Tracking-Link weg). Weil jeder Live-Tag die Engine-Tabellen ersetzt, greift das nur bei einer Sitzung, die nie endete. Fotos löscht die Function nach 7 Tagen, jetzt auch an Tagen ohne neue Uploads (stündlich beim Abruf der Konsole).

**D-74 Restaurant pausiert.** Im Restaurant-Dashboard und per API (`POST /api/v1/restaurant/pause`, `PATCH /api/v1/restaurant`) kann ein Restaurant 15, 30 oder 60 Minuten pausieren und eine Zusatzzeit für die Küche setzen (0–60 min). Während der Pause lehnt die API neue Bestellungen mit 503 `restaurant_paused` und `paused_until` ab. Die Zusatzzeit kommt auf `est_prep_min` jeder neuen Bestellung, simulierte Restaurants sagen entsprechend später zu und kochen länger.

**D-75 Kunde storniert.** In den ersten 2 Minuten und solange die Küche nicht angefangen hat, storniert der Kunde im Tracking (zwei Schritte, kein Browser-Dialog). Das Restaurant bekommt `order.status_changed` mit `cancelled_by: customer`. Später antwortet die Engine mit `too_late` oder `kitchen_started`.

**D-76 Freie Fahrer verteilen, standardmäßig aus.** Getestet: Freie Sim-Fahrer warten alle 5 Minuten neu verteilt bei den Restaurants, für die die Prognose in der nächsten halben Stunde die meisten Bestellungen erwartet, anteilig, nur Überzählige ziehen um, App-Fahrer nie. Über 4 Seeds (180 min) wurde `optimized` dadurch schlechter: Ø 37,2 statt 36,8 min, P90 50,6 statt 50,1, 67,4 statt 67,9 % pünktlich, 5,33 statt 5,12 km je Auftrag. Bei `naive` −0,25 min im Mittel, aber P90 schlechter. Die Disposition plant Fahrer ohnehin erst kurz vor Fertig ein, dafür lohnt das Umparken nicht. Die Regel bleibt in „Regeln“ abschaltbar und ist aus; das Benchmark ist mit ihr aus unverändert.

**D-77 Alarm für die Disposition.** Im Reiter „Lage“ einschaltbar: Ton und Desktop-Hinweis, wenn die Auslastung auf Überlast springt, Essen über 10 Minuten wartet, eine Bestellung über 5 Minuten keinen Fahrer hat oder ein Fahrer über 10 Minuten an der Tür steht. Jeder Hinweis meldet sich einmal, beim Laden der Seite schweigt der Alarm zu dem, was schon da ist. Nur der rechnende Tab meldet, damit mehrere offene Tabs nicht mehrfach klingeln. Funktioniert auch im Hintergrund-Tab.

### Nächster Schritt: Dispatch-Takt in eine Edge Function

Die Engine ist DOM-frei und läuft in Deno. Eine Function `liefo-tick` lädt den Zustand aus `engine_state` und den Tabellen, führt die anstehenden Aufrufe aus `rpc_queue` und die Sim-Sekunden seit dem letzten Takt aus und schreibt die Änderungen zurück. `pg_cron` ruft sie alle 5 s auf (`select cron.schedule('liefo-tick', '5 seconds', …)` mit `net.http_post`). Die Konsole wird dann zur reinen Ansicht. Offene Punkte: Laufzeit pro Takt bei vollem Store (Graph-Laden pro Kaltstart, 3,6 MB) und eine Sperre, damit sich zwei Takte nicht überholen (`pg_try_advisory_lock`).
