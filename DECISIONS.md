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

**D-33 Kalibrierung von Nachfrage und Schichten.** Mittags sind 11 der 15 Fahrer im Dienst (6 bis 15 Uhr, 3 bis 16 Uhr, 2 Langschichten bis 20 Uhr), abends 6 (seit D-78: 18 Fahrer, abends 9). Basisrate: 2,4 Bestellungen je Restaurant und Stunde × Popularität × Tagesprofil (Mittagsspitze 12:30, ×1,95; kleinere Abendspitze 19:15, ×1,45). So ist die Mittagsspitze knapp, aber nicht hoffnungslos überlastet, und Strategieunterschiede werden sichtbar. Bei Überlast liefern alle Strategien gleich schlecht, bei Unterlast liefern alle gleich gut. Startgewichte nach Benchmark über vier Seeds: Leer-km 3, Fairness 0,3, Toleranz der verzögerten Zuweisung 3 min.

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

**D-78 Abendspitze besetzt.** Bisher waren abends 6 Fahrer im Dienst, ab 20 Uhr 4. Bei 23 bis 27 Bestellungen je Stunde zwischen 18 und 20 Uhr waren das 4 bis 4,5 Bestellungen je Fahrerstunde, mittags 3,3. Live kam das als Rückstau an (29.11.: Ø 63 min). Drei Fahrer kommen dazu: Ben (Fahrrad, 17:30–22), Clara (E-Bike, 18–22:30), Yusuf (Auto, 17:30–22). Simuliert 17–23:30 Uhr mit Straßengraph über 3 Seeds: Ø 35 bis 48 statt 62 bis 83 min, P90 49 bis 75 statt 108 bis 157 min, zugestellt 90 bis 100 statt 78 bis 81 von gut 100 Bestellungen. Das Benchmark (11–14 Uhr) ist unverändert. Ein Test hält fest, dass die Abendspitze nicht dünner besetzt ist als die Mittagsspitze.

**D-79 Webhooks pro Versuch signiert, eingebauter Empfänger ohne zweiten Aufruf.** Die Engine signiert beim Einreihen. Im Live-Modus wird jeder Versuch neu signiert (`t` = Zeitpunkt des Versuchs, Body gleich), wie bei Stripe. Sonst ist die Signatur beim letzten Retry 36 min alt, nach einer schlafenden Konsole älter, und ein Empfänger mit Zeitfenster lehnt jeden Retry ab. Am 29.11. um 0:07 Uhr kamen so 34 Zustellungen mit 401 zurück. Zustellungen an den eingebauten Empfänger (`/sink/…` derselben Function) laufen im selben Aufruf statt über HTTP. Das war gut die Hälfte aller Function-Aufrufe; der Free-Plan erlaubt 500 000 im Monat, mit Lasttest kamen rund 3 500 je Konsolen-Stunde zusammen.

**D-80 Hinweis „Restaurant nimmt nicht an“.** Eine Bestellung, die 5 Minuten `created` bleibt, erscheint unter „Hinweise“ und löst den Alarm aus, bei Verdacht auf Doppelbestellung mit diesem Text. Anlass: 12 Bestellungen des Lastgenerators standen am 30.11. drei Stunden unbemerkt. Ursache dort war ein Fehler im Lastgenerator (die Wartezeit der Küche wurde für Ids wie `ord_10y` zu NaN), behoben.

**D-81 ETA-Webhooks gedrosselt, Protokoll-IDs neben der Folge.** Am 30.11. waren 5 467 von 6 270 Webhooks `eta.updated`, im Schnitt 36 je Bestellung: Bei Rückstau verschiebt jede Neuberechnung die ETA wartender Bestellungen. Jetzt kommt `eta.updated` nur, wenn die ETA mindestens 3 min von der zuletzt gesendeten abweicht und die letzte ETA-Meldung mindestens 5 min her ist; jeder Webhook mit ETA zählt als gesendet. Dabei fiel auf: Ereignisse, Entscheidungen, Webhooks und Telemetrie zogen ihre IDs aus derselben Folge wie Bestellungen und Angebote, und die Simulation leitet die Antworten der Fahrer aus den Bestell-IDs ab. Jede Änderung an Webhooks oder Protokollen hat so das Benchmark verschoben (siehe D-62). Diese Zeilen bekommen ihre IDs jetzt neben der Folge (`ev_1a-0`, `ev_1a-1`, …), nach einem Wiederherstellen geht die Zählung am selben Stand weiter. Geprüft: andere Drossel-Werte, gleiches Benchmark. Die Umstellung mischt die Zufallsziehungen einmal neu; neue Referenz über 4 Seeds `optimized` 37,3 statt `naive` 40,2 min, über 16 Seeds 39,8 statt 42,5 min.

**D-82 Storno nach 10 Minuten ohne Annahme.** Wie bei den großen Plattformen: Nimmt das Restaurant eine Bestellung nicht binnen 10 Minuten an (oder bestätigt eine mögliche Doppelbestellung nicht), storniert die Engine sie mit `cancelled_by: timeout`. Gezählt wird ab dem Eingang bei der Plattform (`createdAt`), nicht ab `ordered_at`, sonst würden Bestellungen aus der Warteschlange ohne Konsole (D-52) sofort storniert. Das Restaurant-Dashboard zeigt den Countdown, das Tracking den Grund. Simulierte Küchen nehmen vorher an, das Benchmark ist unverändert.

**D-83 Prognose mit der Kapazität unter Last.** Die Schichtplanung rechnete mit 1,8 Lieferungen je Fahrerstunde, dem Tagesschnitt inklusive ruhiger Stunden, und zeigte tagsüber Lücken, die es nicht gab. Gemessen in der Simulation zur Mittagsspitze mit doppelter und dreifacher Nachfrage: 3,0 bis 3,3. Startwert jetzt 3,0; der heutige Schnitt hebt ihn nur an, senkt ihn nicht. Mit 85 % Auslastung zeigt die Mittagsspitze 15 nötige Fahrer bei 11 geplanten, die Abendspitze 11 bei 9.

**D-84 Tagesbericht je Stunde.** Der Bericht eines Live-Tages enthält jetzt je Stunde Bestellungen, zugestellt, storniert, Ø Lieferzeit und Fahrer im Dienst, im Reiter „Live“ als Tabelle mit Balken und rot markierten Stunden über 3 Bestellungen je Fahrer, in der CSV als zweiter Block. Ältere Berichte bleiben ohne Stunden.

**D-85 Stresstest-Warnung.** Vor dem Start schätzt der Reiter „Live“, ob die Fahrer im Dienst die Testbestellungen plus die offenen schaffen (Kapazität wie D-83). Ab 1 h Rückstau erscheint eine Warnung mit der nötigen Fahrerzahl und dem Knopf „+10 Fahrer“. Anlass: 90 Bestellungen in 3 min auf 4 Fahrer am 30.11.

**D-86 Sync-Takt.** Die Konsole schob ihren Zustand alle 2 s, das war ein Drittel aller Function-Aufrufe. Jetzt: reiner Zustand (Positionen, ETAs) alle 5 s, wartende Webhooks nach 1,5 s, Angebote, Kunden-Push und die Folgen eines Aufrufs von Handy oder API sofort. Antworten laufen weiter über die Schnellspur (D-43).

**D-87 OSM-Kacheln als Ersatzkarte.** Lädt der Kartenstil von OpenFreeMap nicht, zeigten Konsole und Mini-Karten nur einen leeren Hintergrund. Jetzt liegen OpenStreetMap-Rasterkacheln darunter, dieselben wie im Leaflet-Ersatz (D-69). Die Mini-Karte schaltet bei einem Stilfehler sofort um, nicht erst nach 6 s.

**D-88 Tagesabschluss räumt Reste ab.** Der Tageswechsel (D-72) wartete, bis keine Bestellung mehr offen ist. Blieb abends eine Bestellung ohne Fahrer liegen, schloss der Tag nie, und die neuen Fahrer und Einstellungen kamen nicht an. Nach 4 Uhr storniert die Konsole offene Bestellungen (`cancelled_by: day_end`), was ein Fahrer noch hat, gilt als gescheitert; danach schließt der Tag wie bisher.

**D-89 Bildschirm wach halten.** Am 29.11. und 30.11. abends schlief der Mac mit der Konsole ein, die Bestell-API antwortete dann 503. Solange die Konsole live rechnet oder in Bereitschaft wartet und ihr Tab sichtbar ist, hält sie eine Screen Wake Lock. Abschaltbar im Reiter „Live“; Browser ohne Wake Lock bekommen einen Hinweis.

**D-90 Manuell zuweisen und Fahrer sperren.** Die Disposition konnte eine Bestellung schon an einen freien Fahrer umweisen. Jetzt geht sie auch an einen Fahrer auf Tour: Sie wird an der günstigsten Stelle der offenen Stopps eingefügt, ohne die Regel „gleiches oder nahes Restaurant“ der Strategie, die Bündelgrenze gilt weiter; der Fahrer bekommt ein Einfüge-Angebot und kann ablehnen. Außerdem lässt sich ein Fahrer für eine Bestellung sperren. Jede Strategie behandelt das wie eine frische Ablehnung, ein offenes Angebot an ihn wird zurückgezogen, eine noch nicht abgeholte Zuweisung geht zurück an die Disposition. Im Verlauf steht „Fahrer gesperrt“. Die Auswahl zeigt alle Fahrer im Dienst mit „frei“ oder „auf Tour, n Stopps“. Das Benchmark ist unverändert.

**D-91 Verlauf über die Tage.** Im Reiter „Live“ zeigen zwei kleine Diagramme die abgeschlossenen Tage: Bestellungen je Tag (Balken) und Ø Lieferzeit je Tag (Linie, gestrichelt die Zusage von 40 min). Je eine Reihe, keine zweite Achse; Werte beim Überfahren, die Tabelle darunter ist die Tabellenansicht.

**D-92 Code-Beispiele für die Kasse.** Unter „Feste Keys“ stehen kopierfertig: Bestellung anlegen (curl), Webhook-URL setzen (curl) und Signatur prüfen (Node.js, mit Zeitfenster 5 min). Direkt nach dem Erzeugen steckt der neue Key schon drin; das Webhook-Secret bleibt ein Platzhalter mit eigenem Kopierknopf. Ein Test schickt die Beispiel-Bestellung durch die echte API der Engine und prüft das Signatur-Beispiel gegen eine Signatur wie vom Empfänger.

**D-93 Fortsetzen statt Ausgehen oder Löschen.** Drei Fälle beim Neuladen der Konsole oder bei der Übernahme durch die Bereitschaft liefen falsch. (1) Neuer Tag: Die Konsole ging mit „Keine fortsetzbare Live-Sitzung von heute“ aus, der Vortag blieb offen und die API antwortete 503, bis jemand „Live starten“ drückte. Jetzt schließt sie den Vortag mit Bericht und beginnt den neuen Tag, wie der Tageswechsel um 4 Uhr. (2) Nach Mitternacht vor 4 Uhr galt der Abend als „nicht von heute“ und wäre ebenso ausgegangen; jetzt wird er fortgesetzt. (3) Gleicher Tag, aber länger als 30 min ohne Konsole: Der Tag wurde beim Start ohne Bericht gelöscht. Jetzt geht er weiter; Fahrer und Küchen holen die Lücke auf, simulierte Bestellungen für die Zeit ohne Konsole entfallen.

**D-94 Fahrer im Tagesbericht.** Der Bericht eines Live-Tages enthält jetzt je Fahrer: Stunden im Dienst, zugestellte Bestellungen und je Stunde, km und Leer-km-Anteil, Ø Lieferzeit, pünktlich zugestellt, Beschwerden (Rückmeldung „nicht ok“), Trinkgeld und Verdienst nach dem Fahrersatz (D-63). Im Reiter „Live“ über „Fahrer“ neben „Stunden“, rot markiert bei mehr als einer Beschwerde oder unter 50 % pünktlich; in der CSV als dritter Block. Ältere Berichte bleiben ohne Fahrer.

**D-95 Springer bei Überlast.** Neue Einstellung „Springer bei Überlast“ (0, 2, 4, 6, 10; Standard 0). Hält die Lage-Stufe „Überlast“ in der Öffnungszeit 10 Minuten an, ruft die Engine bis zu zwei Springer, danach frühestens alle 5 Minuten weitere, bis die Zahl erreicht ist. Springer starten an einem der Hotspots, heißen „Name (Springer)“ und zählen zur Höchstzahl von 100 Fahrern. Nach 30 Minuten ohne Überlast beenden freie Springer ihre Schicht, beim nächsten Engpass kommen dieselben wieder. Die Lage meldet „n Springer im Dienst“. Aus ist der Standard, das Benchmark ist unverändert; mit vierfacher Nachfrage und 4 Springern kommt der erste nach 10 Minuten.

**D-96 Restaurant-Tablet.** `#/tablet` ist die Restaurant-Oberfläche für Live-Betrieb ohne Kasse: Anmelden mit dem festen Key (D-71, bleibt nur auf dem Tablet), alle 10 s neue Bestellungen. Drei Spalten Neu, In der Küche, Fertig; neue Bestellungen mit Countdown bis zum Storno (D-82), Zubereitungszeit in 5-min-Schritten, Annehmen, Ablehnen, mögliche Doppelbestellung behalten oder verwerfen, „Fertig melden“, Fahrer-ETA. Oben Pause 15/30/60 min, Zusatz-Vorlauf und ein Ton bei neuer Bestellung. Dafür bekommt die API `GET /api/v1/orders` (eigene Bestellungen, offene und die der letzten 3 h, höchstens 60, mit Positionen und Vorname) und das Feld `accept_by` an jeder Bestellung.

**D-97 Offline-Alarm aufs Handy.** Am 29.11. und 30.11. fiel die Konsole abends aus, ohne dass es jemand merkte (D-89). Jetzt prüft `pg_cron` jede Minute in der Datenbank, ob die Konsole live ist und seit 2 Minuten nichts gemeldet hat. Nur dann, zwischen 11:00 und 23:30 und wenn ein Alarm-Handy gekoppelt ist, ruft es die Function (`/cron/watch`, mit einem Token, das die Migration im Vault erzeugt), die einmal pro Ausfall eine Push-Nachricht schickt und eine Entwarnung, sobald die Konsole wieder meldet. Eine normale Minute kostet keinen Function-Aufruf. Handys koppeln sich wie ein Browser mit einem Einmal-Code aus der Konsole („Handy für Offline-Alarm koppeln“, Seite `#/alarm`, höchstens 5), „Test-Alarm senden“ prüft den Weg. „Live beenden“ meldet das jetzt der Function: kein Alarm, und die Bereitschaft (D-51) übernimmt einen bewusst beendeten Betrieb nicht mehr. Bleibt eine Konsole über Nacht live und öffnet am nächsten Tag um 11 Uhr niemand eine, kommt ebenfalls ein Alarm, denn die API antwortet dann 503.

**D-98 Function-Aufrufe im Free-Plan.** Am 01.12. rief die Konsole die Function rund 1 050-mal pro Stunde ohne Bestellungen und 1 850-mal in der Öffnungszeit auf, die Bereitschaft dazu 360-mal: durchgehend wären das über 1,3 Mio. im Monat, der Free-Plan hat 500 000. Drei Ursachen: Der Worker meldet den Sim-Zustand alle 3 s, und das allein löste alle 5 s einen Push aus, auch nachts mit leerem Delta. Ab 10:30 war Realtime weg und kam nicht wieder, die Konsole holte 90 Minuten lang alle 3 s ab. Die Bereitschaft fragte alle 10 s. Jetzt: Der Sim-Zustand fährt bei jedem Push mit und wird allein höchstens jede Minute gespeichert. Der Zustand geht alle 10 s statt 5 s (die Tracking-Seite fragt ohnehin alle 8 s). Der Pull ist der Herzschlag: mit Realtime alle 20 s, ohne alle 5 s, nach einem Fehler nach 3 s. Ein Realtime-Kanal, der abbricht, wird nach 5, 10, 20 … höchstens 60 s neu aufgebaut, der Heartbeat läuft aus einem Worker und damit auch im Hintergrund-Tab. Lesende API-Aufrufe lösen keinen Extra-Push aus. Die Bereitschaft fragt alle 30 s und übernimmt nach 45 s ohne Lebenszeichen. Erwartet: etwa 240 Aufrufe pro Stunde ohne Bestellungen, 700 in der Öffnungszeit, 120 für eine Bereitschaft; rund 350 000 im Monat für eine Konsole rund um die Uhr. Der Reiter „Live“ zeigt die Aufrufe dieser Konsole pro Stunde und hochgerechnet.

**D-99 Tablet liest aus der Datenbank.** Jede Abfrage des Tablets lief als Aufruf über die Konsole: GET, Pull, Antwort-Push, Extra-Push, mit zwei GETs alle 10 s rund 36 Aufrufe pro Minute; ein Tablet hätte das Kontingent allein verbraucht. Jetzt beantwortet die Function `GET /api/v1/orders` und `GET /api/v1/restaurant` direkt aus den gespeicherten Tabellen, wie schon `/track` und `/driver/state`. Die Felder sind die der Engine (`view`, `listView`, `restaurantView`); ein Test lässt eine Simulation laufen und vergleicht beide Antworten Feld für Feld. Der Stand ist höchstens einen Sync (10 s) alt. Der Header `X-Liefo-Console: online|offline` sagt, ob gerade eine Konsole läuft; das Tablet zeigt dann, dass Annehmen erst wieder geht, wenn sie läuft, statt leer zu werden. Das Tablet fragt Bestellungen alle 20 s ab, im Hintergrund alle 60 s, das Restaurant jede Minute und nach jeder Aktion: rund 4 Aufrufe pro Minute.

**D-100 Alarm erst nach angekommenem Push.** Bisher galt ein Ausfall als gemeldet, sobald die Function es versucht hatte, auch wenn der Push-Dienst ablehnte; dann kam für diesen Ausfall nichts mehr. Jetzt zählt er erst als gemeldet, wenn mindestens ein Push angenommen wurde. Sonst versucht es die nächste Minute erneut (Handys mit 404/410 fallen dabei weg). Dabei behoben: Ein Webhook-Test machte die Signatur kaputt, indem er das letzte Zeichen durch `0` ersetzte; war es schon `0`, blieb sie gültig und der Test schlug in einem von 16 Läufen fehl.

**D-101 Tablet per Realtime wecken.** Die Konsole merkt sich, welche Restaurants eine neue Bestellung oder einen neuen Status haben, und schickt sie mit dem nächsten Push mit. Die Function weckt deren Tablets über einen Broadcast ohne Inhalt. Das Thema leitet sie aus dem Hash des festen Keys ab (`tab-` + SHA-256 von `tablet:<Key-Hash>`), das Tablet aus dem Key selbst; wer das Thema nicht kennt, kann nicht mithören, und es verrät nur, wann sich etwas tut. Das Tablet holt dann sofort ab (mehrere Wecker innerhalb von 1,5 s zusammen) und fragt sonst nur noch jede Minute, ohne Realtime alle 20 s. Eine neue Bestellung steht damit nach 1 bis 2 s statt nach bis zu 20 s auf dem Tablet.

**D-102 Nachtruhe.** Zwischen 0:30 und 10:30 pausiert die Konsole, sobald keine Bestellung und kein Aufruf mehr offen ist: kein Pull, kein Push, kein Realtime. Vorher meldet sie der Function, bis wann (`/console/rest`, `rest_until` im Status), damit eine Bereitschaft nicht übernimmt. Um 10:30 startet sie wie nach einem Neuladen: Vortag abschließen, neuen Tag beginnen, die Bestellungen der Nacht aus der Warteschlange (D-52) anlegen. Ein Neuladen in der Nacht ruht weiter. Wer die Konsole nachts von Hand startet oder „Jetzt starten“ drückt, hat bis zum Morgen keine Nachtruhe. `stopped` wird dabei nicht gesetzt: Wacht die Konsole nicht auf (Rechner aus), kommt ab 11 Uhr der Offline-Alarm (D-97). Die Bereitschaft übernimmt frühestens 45 s nach `rest_until`. Abschaltbar im Reiter „Live“. Spart rund 2 400 Aufrufe pro Nacht. Ein Test mit verstellter Uhr prüft: Ruhe ab 0:31 mit `until` 10:30, vier Stunden kein Aufruf, um 10:31 zuerst `claim`.

**D-103 QR-Codes für Handys und Tablets.** Fahrer-App, Alarm-Seite und Tablet-Seite haben im Reiter „Live“ einen QR-Code. Der Code für das Alarm-Handy enthält den Einmal-Code, die Alarm-Seite füllt ihn ein. Nach „Erzeugen“ eines festen Keys erscheint ein QR-Code, der das Tablet direkt anmeldet; das Tablet speichert den Key und nimmt ihn sofort aus der Adresse. Der Encoder (uqr, MIT, 79 KB, nur beim Anzeigen geladen) liefert die Modul-Matrix, gezeichnet wird ein einzelner SVG-Pfad. Geprüft: Die gerenderten Codes für alle drei Links lassen sich mit jsQR bei 168 px fehlerfrei lesen.

**D-104 Fahrer über 7 Tage.** Aus den Fahrerzeilen der Tagesberichte (D-94) je Fahrer über die letzten sieben Berichtstage: Tage, Stunden, Zustellungen, je Stunde, Pünktlichkeit (nach Zustellungen gewichtet) mit Pfeil für den letzten Tag gegen die Tage davor (±5 Punkte), die Werte je Tag, Beschwerden und Verdienst. Rot ab drei Beschwerden oder unter 60 % pünktlich. Fahrer werden über den Namen zusammengeführt; Springer heißen „Name (Springer)“ und stehen getrennt.

**D-105 Server-Konsole ohne Browser.** Bisher stand der Live-Betrieb, sobald kein Browser rechnete; ab 01.12. 12:03 eine Woche lang. Jetzt rechnet dann die Edge Function `liefo-tick` weiter. Sie startet, wenn `pg_cron` jede Minute in der Datenbank sieht, dass keine Browser-Konsole meldet (60 s) und etwas offen ist (unbeantworteter Aufruf, offene Bestellung, Webhook in Wiederholung), oder sofort, wenn ein Aufruf keine laufende Konsole findet (`liefo` ruft `/kick`). Ein Lauf geht bis kurz vor die nächste volle Minute: Zustand laden oder, an einem neuen Tag, den Vortag mit Bericht schließen und den Tag beginnen (wie D-93, die Sitzungs-Keys des Vortags gelten weiter), Uhr nachziehen, alle 1,5 s die Warteschlange abholen, Zustand mit jeder Antwort und alle 10 s speichern. Er spricht dieselbe Konsolen-API wie der Browser, aber im selben Prozess mit einem Token, das nur in diesem Worker existiert, also ohne weitere Aufrufe. Aufrufe, Benachrichtigungen und Tageswechsel sind derselbe Code wie im Browser (`sim/calls.ts`, `live/rpc.ts`), die Engine unverändert. `pnpm build` erzeugt daraus `supabase/functions/liefo/server-console.js` (136 KB), CI prüft, dass die eingecheckte Datei aktuell ist. Deployt wird ein Commit: Der Einstieg der Function importiert `tick.ts` von raw.githubusercontent.com mit fester Commit-ID, Supabase bündelt das beim Deploy, und es läuft genau der getestete Stand. Anders als der Browser: keine simulierten Bestellungen, nur echte (API, Tablet, Fahrer-Handys), simulierte Fahrer liefern weiter; ist nichts mehr offen, endet der Lauf und es folgt keiner. Ein Browser hat Vorrang: „Live starten“, Neuladen oder die Bereitschaft übernimmt ohne „Übernehmen“, der laufende Lauf bekommt 409 und hört auf. Sperre: ein Lease in `engine_state`, in einem SQL-Befehl genommen. Ohne Browser antwortet die API damit nicht mehr 503: neue Bestellungen kommen als 202 und werden binnen Sekunden angelegt (nachts um 10:30), andere Aufrufe warten bis 12 s. Gemessen mit Straßengraph: Graph laden 344 ms pro Kaltstart, ein 55-s-Lauf samt Laden aus der Datenbank 90 ms CPU um 13 Uhr und 200 ms um 22 Uhr, die Grenze ist 2 s pro Aufruf. Live am 08.12.: Der erste Lauf schloss den 01.12. (15 offene Bestellungen storniert, Bericht geschrieben) und begann den 08.12.; ein Aufruf in der Warteschlange war 3,2 s nach dem Einreihen beantwortet, samt Kaltstart, Graph und Zustand, mit 16 ms Engine-Zeit. Unter dreifacher Überlast braucht der Optimierer einzelne Sekunden bis 6,5 s; deshalb endet ein Lauf nach 1,3 s Engine-Zeit, und nach einem Lauf, der nicht sauber endete, verteilt der nächste greedy (gespeichert wird der Optimierer). Kosten: ein Aufruf pro Minute, solange etwas offen ist; ruhige Minuten kosten nichts. Die Alarm-Handys bekommen einmal „Server übernimmt“; der Offline-Alarm meldet bei eingeschalteter Server-Konsole nur noch Aufrufe, die 2 min niemand beantwortet. Abschaltbar im Reiter „Live“ für alle Konsolen, dann wie vorher.

**D-106 Selbsttest am Morgen.** Um 10:55 legt `liefo-watch` einen lesenden Aufruf (`GET /api/v1/restaurant` des ersten Restaurants) in die Warteschlange. Eine laufende Konsole beantwortet ihn wie jeden anderen, sonst startet er die Server-Konsole (D-105), die dabei auch den Vortag mit Bericht schließt. Ist er nach 2 Minuten unbeantwortet, gilt das als Ausfall, auch bei ausgeschalteter Server-Konsole; der Alarm kommt ab 11:00 („Selbsttest ohne Antwort“), bevor die erste echte Bestellung wartet. Der Testaufruf bleibt in der Warteschlange bis zur täglichen Aufräumung, der Reiter „Live“ zeigt das Ergebnis („Selbsttest Di., 10:55: beantwortet nach 3,2 s“). Kosten: ein Aufruf am Tag, an Tagen ohne Browser ein Server-Lauf.

**D-107 Küchenbon am Tablet.** Angenommene Bestellungen haben „Bon drucken“; mit „Bon beim Annehmen“ (bleibt auf dem Tablet gespeichert) druckt das Tablet nach jedem erfolgreichen Annehmen. Der Bon ist für 80-mm-Thermodrucker gesetzt und geht über den Druckdialog des Tablets (AirPrint, Android-Druckdienst), ohne Treiber oder Konto: Restaurant, groß „Tüte“ mit dem Code, den der Fahrer beim Abholen eingibt (letzte drei Zeichen der Bestellnummer, D-47), Bestellnummer, Zeit, Zubereitung, Vorname, kontaktlos, Positionen, Betrag und bezahlt oder bar. Ein Test prüft den Code gegen die Abholung in der Engine.

**D-108 Wochenbericht aufs Alarm-Handy.** Montags zwischen 10:30 und 10:45 schickt `liefo-watch` einmal pro Kalenderwoche `/cron/weekly`: die sieben Tage vor heute gegen die sieben davor aus den Tagesberichten (D-72), Bestellungen mit Veränderung in Prozent, zugestellt, Ø Lieferzeit und Pünktlichkeit (nach Zustellungen gewichtet), stärkster Tag. Nur Kennzahlen, keine Personendaten. Ohne gekoppeltes Handy passiert nichts.

**D-109 Verlauf der Server-Läufe.** Die Server-Konsole hebt ihre letzten 20 Läufe auf (Start, Dauer, Ergebnis, Anfragen, Pushes, Engine-CPU, neuer Tag, Fehler). Der Reiter „Live“ zeigt sie aufklappbar mit der Zahl der Läufe heute; jeder Lauf ist ein Function-Aufruf.

**D-110 Auslastung auf dem Tablet.** Beide Konsolen schicken mit jedem Stand die Stufe der Fahrer-Auslastung (D-46) samt Zusatzminuten und, ob neue Bestellungen gerade abgelehnt werden (Regel „bei Überlast ablehnen“). Die gespeicherten Lesesichten geben das im Kopf `X-Liefo-Load` mit, aber nur, solange eine Konsole meldet; ein alter Stand wäre irreführend. Das Tablet zeigt bei „viel los“ und „überlastet“ einen Hinweis mit den Zusatzminuten und bei Annahmestopp einen roten: Das Restaurant erfährt davon, bevor seine Kasse 503 bekommt, und kann Telefonkunden vorwarnen. Kein zusätzlicher Aufruf, der Kopf kommt mit der ohnehin laufenden Abfrage.

**D-111 Verfügbarkeit pro Tag.** `liefo-watch` zählt jede Minute, wer Anfragen beantworten könnte: Browser-Konsole, Server-Konsole, „bereit“ (keine Konsole läuft, die Server-Konsole würde bei einem Aufruf starten) oder „Ausfall“ (niemand, oder Anfragen liegen seit 2 min). „Bereit“ und „Ausfall“ zählen nur 11:00–23:30. 14 Tage bleiben in `engine_state` `uptime`. Beim Speichern eines Tagesberichts hängt die Function die Minuten dieses Tages an; die Berichtstabelle hat die Spalte „Ausfall“ (alle Werte im Tooltip), der Reiter „Live“ zeigt den heutigen Stand, der Wochenbericht nennt Notbetrieb und Ausfall, wenn es sie gab. Berichte vor D-111 zeigen „–“.

**D-112 Testbon und Webhook-Test.** Unter „Heute“ auf dem Tablet druckt „Testbon drucken“ einen Bon mit Umlauten, um Drucker, Papierbreite und Schrift vor der ersten Bestellung zu prüfen. In der Konsole schickt „Webhook testen“ je Restaurant ein signiertes Ereignis `ping` an das eingetragene Ziel, mit denselben Köpfen und derselben Signatur wie Bestell-Ereignisse (D-79), und meldet Status und Dauer in Worten (z. B. 401: Secret passt vermutlich nicht; 3xx: Weiterleitungen folgen wir nicht). Ziele außer dem eingebauten Empfänger müssen https sein, wie bei echten Ereignissen.

**D-113 „Heute“ auf dem Tablet.** `GET /api/v1/today` (nur Live-Modus, aus den gespeicherten Zeilen wie D-99) liefert dem Restaurant Bestellungen, angenommen, zugestellt, abgelehnt, storniert, offen, Ø Zubereitung (angenommen bis fertig), Ø Warten auf den Fahrer (fertig bis abgeholt), Ø Lieferzeit, Pünktlichkeit und Warenwert. Das Tablet lädt es nur beim Aufklappen und auf Knopfdruck, also ohne laufende Kosten.

**D-114 Überlast-Alarm aufs Handy.** Die Konsolen schicken mit der Auslastung jetzt auch, seit wann sie gilt, wie viele Bestellungen ohne Fahrer sind und wie viele Fahrer etwa fehlen (aus der Engine, unverändert). Meldet eine Konsole seit 15 Minuten „überlastet“, ruft `liefo-watch` zwischen 11:00 und 23:30 einmal je Überlast-Phase `/cron/overload`; die Alarm-Handys bekommen z. B. „Überlast seit 17 min: Lieferzeiten etwa +20 min, 7 Bestellungen ohne Fahrer, etwa 3 Fahrer zusätzlich nötig“, bei Annahmestopp mit dem Zusatz. 15 Minuten, weil kurze Spitzen sich meist selbst auflösen und ein Springer ohnehin eine Viertelstunde braucht. Unplausible Werte einer Konsole (z. B. ein Beginn vor mehr als zwei Tagen) werden nicht gespeichert.

**D-115 Verfügbarkeit als Leiste.** Der Reiter „Live“ zeigt die gespeicherten Tage (bis 14) als je einen gestapelten Balken in Minuten: Browser, Server, bereit, Ausfall, alle Tage auf einer Skala, neuester oben, die Ausfall-Minuten als Text daneben, alle Werte im Tooltip. Farben aus der geprüften Palette (Kategorien blau, orange, türkis; Ausfall im Statusrot), Abstände 2 px statt Rahmen. Die Leiste erscheint ab zwei gespeicherten Tagen.

**D-116 Tagesabschluss am Tablet.** „Tagesabschluss drucken“ lädt „Heute“ neu und druckt Bestellungen, angenommen, zugestellt, abgelehnt, storniert, offen, die Ø-Zeiten, Pünktlichkeit, Umsatz und neu das Bargeld, das die Fahrer für zugestellte, nicht bezahlte Bestellungen kassiert haben, als Grundlage für den Abgleich am Abend. Sind noch Bestellungen offen, steht das auf dem Bon.


**D-117 Fahrer um Einspringen bitten.** Bei Überlast fehlen Fahrer, und die Disposition muss sie bisher anrufen. Jetzt schickt `/console/call-drivers` allen Fahrern mit eingeschalteten Benachrichtigungen, die gerade nicht im Dienst sind, einen Push „Kannst du einspringen?“ mit den Zusatzminuten; er öffnet die Fahrer-App mit einem Hinweis über „Schicht starten“ (auch schon auf dem Anmeldeschirm). Auslöser: der Knopf im Reiter „Live“ und in der Lage bei Überlast, und `liefo-watch` zusammen mit dem Überlast-Alarm nach 15 Minuten (D-114). Höchstens alle 10 Minuten, sonst 429 mit der Wartezeit; der Zeitpunkt steht in `engine_state` `ops`. Unverbindlich, niemand wird eingeteilt; wer kommt, startet seine Schicht wie sonst.

**D-118 Monatsabrechnung je Restaurant.** Die Konsole lädt bis 62 Tage Tagesberichte (`/console/reports` mit `days`, 1–62, sonst 31) und bietet je Monat eine CSV mit einer Zeile pro Restaurant: Tage mit Bestellungen, Bestellungen, zugestellt, storniert, abgelehnt, Warenwert, Liefergebühren, Trinkgeld, davon bar beim Fahrer, Ø Lieferzeit und Ø Wartezeit an der Theke (nach Zustellungen gewichtet), später fertig als geplant, Rückmeldungen. Grundlage für Rechnungen; Tage ohne Bericht fehlen, das steht neben dem Knopf. Die Tages-CSV hat die Spalte „davon bar beim Fahrer“ jetzt auch. Bargeld steht erst in Berichten ab 08.12.

**D-119 „Gestern“ am Tablet.** `GET /api/v1/yesterday` (nur Live-Modus) liefert dem Restaurant seine Zeile aus dem Tagesbericht des Vortags: Bestellungen, zugestellt, storniert, abgelehnt, Warenwert, Gebühren, Trinkgeld, Bargeld, Ø Lieferzeit, Ø Fahrer an der Theke, später fertig als geplant, Rückmeldungen. 404, solange der Vortag nicht abgeschlossen ist. Das Tablet lädt es nur beim Aufklappen, also ohne laufende Kosten.

**D-120 Schichtwünsche aus der Fahrer-App.** Fahrer tragen im Live-Modus unter „Wann kannst du in den nächsten Tagen?“ je Tag ein Zeitfenster ein (morgen bis in 7 Tagen, halbe Stunden zwischen 10:00 und 24:00, mindestens eine Stunde); ein neuer Eintrag ersetzt den alten, „Löschen“ entfernt ihn. Tabelle `shift_wishes` (Fahrer, Tag, von, bis; RLS ohne Policies, nur die Function liest und schreibt), die tägliche Aufräumung löscht vergangene Tage. Die Migration dafür wurde am 08.12. nicht angewendet und ging am 09.12. in `shift_plan_cash` auf (D-122 bis D-145), angewendet am 09.12. abends. Der Reiter „Live“ zeigt alle Wünsche ab heute und für morgen die Zahl je Stunde, zum Planen neben der Prognose (D-64). Unverbindlich und ohne Einteilung: Ein Schichtplan mit Zusage wäre ein eigener Schritt.

**D-121 Bedarf neben den Wünschen.** Der Schichtplan im Reiter „Live“ zeigt für morgen je Stunde 11–22 Uhr drei Zeilen: Bedarf, Wünsche, bestätigt; Stunden mit weniger Wünschen als Bedarf sind rot, darüber steht, in wie vielen Stunden Fahrer fehlen. Der Bedarf kommt aus den Tagesberichten (Stunden seit D-84): je Stunde der Median der Bestellungen über die letzten drei oder mehr Berichte desselben Wochentags (8 Wochen), sonst über alle Berichte der letzten 4 Wochen, umgerechnet wie die Prognose (D-64) mit 3 Lieferungen je Fahrerstunde und 85 % Auslastung. Median, weil ein Lasttest-Tag (28.11.: 942 Bestellungen) oder ein Tag mit Konsolenausfall (01.12.) sonst den Schnitt bestimmt. Mit weniger als drei Berichten mit Stunden zeigt die Konsole das Standardprofil der Simulation und sagt das dazu. Gerechnet in der Function (`plan.ts`), damit die Erinnerung um 18 Uhr (D-125) dieselbe Zahl nimmt; ein Test hält die Konstanten gleich mit der Engine. Ein bestätigter Wunsch zählt mit seiner bestätigten Zeit.

**D-122 Schichtplan mit Zusage.** Je Wunsch wählt die Disposition ein Fenster innerhalb des Wunschs (halbe Stunden, mindestens 1 h) und bestätigt (`/console/shift-confirm`); der Fahrer bekommt einen Push „Schicht bestätigt: Mi., 10.12. 11:00–15:00“. „Zurücknehmen“ schickt „Schicht zurückgenommen“. Einen bestätigten Tag kann der Fahrer nicht mehr ändern oder löschen (409 mit „Änderungen bitte mit der Disposition absprechen“); die App zeigt ihn grün mit dem Wunsch daneben, und ein Link mit `wish=1` öffnet die Wünsche gleich. 30 Minuten vor Beginn erinnert ein Push („Deine Schicht beginnt um 11:00“), außer der Fahrer ist schon im Dienst; `liefo-watch` prüft das jede Minute in SQL und ruft `/cron/shift-reminders` nur, wenn eine Erinnerung fällig ist, die Function markiert sie vor dem Senden (keine doppelte). Eine bestätigte Schicht legt in der Engine keine geplante Schicht an (Engine unverändert); die Prognose von heute zählt sie deshalb nicht als geplant. Neue Spalten in `shift_wishes`: confirmed_from, confirmed_to, confirmed_at, reminded_at, mit Prüfungen in der Datenbank (Fenster im Wunsch, beide oder keins).

**D-123 Bargeld je Fahrer.** Die Konsole zeigt je Fahrer, was er heute für bar bezahlte, zugestellte Bestellungen kassiert hat (aus dem Live-Tag, wer die Zuweisung hält, wie D-94), was er abgegeben hat und was offen ist. Die Disposition trägt den gezählten Betrag ein und klickt „Abgegeben“ (`/console/cash-handover`); ein negativer Betrag korrigiert eine Eingabe. Gespeichert in `cash_handovers` (Fahrer, Geschäftstag, Cent), 90 Tage; der Geschäftstag wechselt wie der Live-Tag um 4 Uhr (D-127). Die Fahrer-App lädt `/driver/cash` beim Öffnen und nach jeder Zustellung und zeigt „Bar kassiert heute 42,50 € (diese Schicht 18,00 €), abgegeben 40,00 € · offen 2,50 €“, nach Schichtende mit „Bitte 2,50 € bei der Disposition abgeben“. Der Tagesbericht hat je Fahrer „bar kassiert“ (Tabelle und CSV), ab Berichten vom 09.12.

**D-124 Monatsabrechnung zum Drucken.** Neben der Monats-CSV (D-118) druckt „Drucken / PDF“ je Restaurant eine A4-Seite über den Druckdialog (dort auch „Als PDF sichern“): Zeitraum der Berichte, Kennzahlen, Warenwert, Liefergebühren, Trinkgeld, davon bar, und die Tage mit Bestellungen darunter. Fußzeile: aus den Tagesberichten erstellt, Übersicht als Grundlage für die Rechnung, keine Rechnung; Liefo berechnet keine Provision und keine Steuer. Benannte Druckseite (`@page statement`), damit der 80-mm-Bon des Tablets (D-107) unberührt bleibt.

**D-125 Erinnerung am Vorabend.** Um 18:00 (einmal am Tag, `ops.wishReminder`) ruft `liefo-watch` `/cron/wish-reminder`, wenn ein Live-Tag läuft und mindestens ein Fahrer-Handy Benachrichtigungen hat. Die Function rechnet den Bedarf für morgen (D-121) gegen Wünsche und bestätigte Schichten; gibt es Stunden mit zu wenig Fahrern, bekommen die Fahrer ohne Eintrag für morgen einen Push „Für morgen fehlen Fahrer, vor allem 12–14 Uhr und 18–19 Uhr. Kannst du?“, der die Wünsche in der App öffnet. Ohne drei Tagesberichte mit Stunden oder ohne Lücke geht nichts raus. Kosten: höchstens ein Function-Aufruf am Tag.

**D-126 Absage durch den Fahrer.** Eine bestätigte Schicht, die noch nicht begonnen hat, kann der Fahrer in der App mit Grund absagen (3–120 Zeichen, `/driver/shift-cancel`). Die Alarm-Handys bekommen einen Push mit Name, Zeit und Grund; der Schichtplan zeigt die Zeile rot mit dem Grund, sie zählt weder als Wunsch noch als bestätigt, und die Disposition kann sie nur noch entfernen (ohne Push), nicht wieder bestätigen. Der Fahrer kann den Tag danach neu eintragen. Ein laufendes Tausch-Angebot endet mit der Absage. Die 18-Uhr-Erinnerung (D-125) fragt den Fahrer, der abgesagt hat, nicht erneut, rechnet seine Stunden aber als Lücke. Begonnene Schichten: 409, „bitte direkt bei der Disposition melden“. Gründe liegen nur bis Tagesende in der Datenbank (Aufräumung vergangener Tage).

**D-127 Offenes Bargeld beim Tagesabschluss.** Bargeld zählt nach Geschäftstag (Berliner Datum, Wechsel um 4 Uhr wie der Live-Tag), damit eine Abgabe nach Mitternacht zur Abendschicht gehört. Um 23:45 prüft `liefo-watch` in SQL, ob es zugestellte Barzahlungen gibt; nur dann rechnet `/cron/cash-check` je Fahrer kassiert minus abgegeben und schickt den Alarm-Handys „Bargeld noch offen: Lea 12,50 €, Can 4,00 € (zusammen 16,50 €)“, einmal am Tag. Beim Speichern des Tagesberichts trägt die Function je Fahrer das Abgegebene ein (`handedCents`; dafür hat jede Fahrerzeile jetzt `driverId`), die Tabelle zeigt „offen“ in Rot, die CSV hat „bar abgegeben“. Der Wochenbericht nennt Fahrer mit nicht abgegebenem Bargeld aus Tagen, die Abgaben erfasst haben.

**D-128 Wochenansicht des Schichtplans.** Unter „Morgen“ zeigt der Schichtplan ein Raster heute + 6 Tage × 11–22 Uhr; jede Zelle „bestätigt/Bedarf“ mit Zeichen und Tönung: ✓ grün = bestätigte Schichten reichen, ○ gelb = nur mit Wünschen, noch bestätigen, ✕ rot = zu wenig Fahrer, – = kein Bedarf; Text bleibt schwarz, der Status steht nie nur in der Farbe, Details im Tooltip. Bedarf je Tag aus `needForDay` (D-121) in der Function; Tage ohne drei Berichte markiert „°“ und rechnen mit dem Standardprofil. Bei schmaler Konsole scrollt das Raster seitlich.

**D-129 Bestätigte Schichten in der Prognose.** Die Prognose in der Lage zählt im Live-Modus bestätigte Schichten, die noch nicht begonnen haben, als „+N best.“ zu „geplant“ und rechnet die Lücke damit. Die Engine bleibt unverändert: eine bestätigte Schicht als geplante Schicht in den Store zu schreiben, ließe die Simulation sie für einen nicht angemeldeten Fahrer selbst starten (sim/simulation.ts startet geplante Schichten von Fahrern ohne Handy). Stattdessen lädt die Konsole alle 10 Minuten `/console/wishes` mit `need: false` (ohne Berichte) und zählt Fahrer, die im Store für diese Stunde keine Schicht haben. Stunden nach Mitternacht gehören zum nächsten Kalendertag.

**D-130 Schicht tauschen.** Ein Fahrer bietet eine bestätigte, nicht begonnene Schicht zum Tausch an (`/driver/swap-offer`, zurückziehbar); Fahrer ohne eigene Schicht an dem Tag bekommen einen Push und sehen sie in der App unter „Schichten zu vergeben“. Wer „Übernehmen“ drückt (`/driver/swap-take`), wird eingetragen, solange niemand schneller war (sonst 409); die Alarm-Handys bekommen „Tausch wartet auf Freigabe“. Die Disposition gibt im Schichtplan frei (`/console/swap`): Der Übernehmende bekommt die Schicht als bestätigt (sein Wunsch für den Tag wird ersetzt), die Zeile des Abgebenden verschwindet, beide bekommen einen Push. Ablehnen lässt das Angebot offen. Spalten `swap_offered_at`, `swap_to` in `shift_wishes` mit Prüfungen (nur bei bestätigter, nicht abgesagter Schicht, nie an sich selbst).

**D-131 Alarm bei Nichterscheinen.** 15 bis 60 Minuten nach einem bestätigten Beginn prüft `liefo-watch` in SQL jede Minute, ob der Fahrer noch außer Dienst ist (`drivers.status = 'offline'`); nur dann ruft es `/cron/no-show`. Die Function markiert die Schicht (`noshow_at`, einmal je Schicht), schickt den Alarm-Handys „Fahrer nicht erschienen: Lea (11:00–15:00)“ und fragt Fahrer außer Dienst wie bei D-117 (mit dessen 10-Minuten-Sperre). Der Schichtplan zeigt „⚠ nicht erschienen“ an der Zeile; startet der Fahrer später doch, steht im Tagesbericht der späte Start.

**D-132 Geplant gegen gefahren.** Beim Speichern des Tagesberichts hängt die Function die bestätigten Schichten des Tages an (`shiftPlan`: Fahrer, von, bis, abgesagt, nicht erschienen); die Konsole schreibt je Fahrer den ersten Schichtbeginn dazu (`firstStartMin`, aus der Engine). Die Fahreransicht des Berichts zeigt darunter „Plan, Std. geplant, Start, Std. gefahren“ mit pünktlich, „12 min später“ (mehr als 5 min), „nicht erschienen“ oder „abgesagt“; „Fahrer über 7 Tage“ (D-104) hat die Spalten „geplant“ und „spät / fehlt“, auch für Fahrer, die gar nicht gefahren sind. Damit der Bericht die Schichten noch findet, wenn er erst am späten Vormittag geschrieben wird, löscht die Aufräumung Wünsche erst ab vorgestern.

**D-133 Verdienstgrenze je Fahrer.** Im Schichtplan lässt sich je Fahrer eine Monatsgrenze in Euro eintragen (`driver_limits`, `/console/limit`), etwa für einen Minijob; die gültige Grenze trägt die Disposition selbst ein, Liefo kennt keine gesetzlichen Werte. Beim Bestätigen warnt die Zeile, wenn der Fahrer damit voraussichtlich darüber käme: Verdienst des Monats laut Tagesberichten (Fahrerzeilen mit `driverId`, ab 09.12.) plus bestätigte Schichten ab heute plus die neue Schicht, je mal seinem Stundenverdienst aus den letzten 60 Tagen (mindestens 2 h, sonst der Flotte). Eine Schätzung mit dem App-Tarif (D-63), keine Lohnabrechnung; bestätigen bleibt möglich.

**D-134 Quittung für die Bargeld-Abgabe.** Nach jeder Abgabe bekommt der Fahrer einen Push „40,00 € abgegeben – heute noch offen: 2,50 €“ (oder „damit ist heute alles abgegeben“, bei einer Korrektur „Korrektur −40,00 €“). Die Konsole meldet, ob die Quittung zugestellt wurde.

**D-135 Wochenplan per Push.** Montags um 9:00 schickt `liefo-watch` (einmal je Woche, `ops.weekPlan`) über `/cron/week-plan` jedem Fahrer mit bestätigten Schichten in den nächsten sieben Tagen eine Liste „Mo., 14.12. 11:00–15:00 · Mi., 16.12. 18:00–22:00“; abgesagte zählen nicht. Spätere Bestätigungen kommen wie bisher einzeln (D-122).

**D-136 Hinweis auf fehlende Migration.** Fehlt eine Tabelle, die die Function braucht (Postgres `42P01`, PostgREST `PGRST205`), antwortet sie mit 503 `schema_missing` und dem Satz, welche Migration im SQL-Editor auszuführen ist, statt mit 500. `/console/schema` prüft die Tabellen der jüngsten Migration (`shift_wishes`, `cash_handovers`, `driver_limits`, `wish_patterns`) und nennt die fehlenden; die Konsole fragt das einmal je Live-Start und zeigt oben im Reiter „Live“ einen Kasten mit Tabellen und Dateipfad. Anwenden kann nur der Projektinhaber: Über den Connector lief die Migration fünfmal in eine Zeitüberschreitung, weil die Rückfrage unbeantwortet blieb; im sechsten Anlauf (09.12. abends) ging sie durch.

**D-137 Plan vorschlagen.** „Vorschlag für morgen“ im Schichtplan füllt die Stunden, in denen bestätigte Fahrer fehlen (Bedarf aus D-121, sonst Standardprofil), aus den offenen Wünschen: gierig, zuerst der Wunsch, der die meisten fehlenden Stunden deckt, bei Gleichstand der kürzere, dann nach Name. Das Fenster ist der Wunsch, beschnitten auf die fehlenden Stunden, mindestens 1 h. Wer mit der Schicht über seine Verdienstgrenze käme (D-133), wird nicht vorgeschlagen, sondern genannt; Stunden, die danach noch fehlen, ebenso. Bestätigt wird erst mit „Ausgewählte bestätigen“, nacheinander über `/console/shift-confirm` mit Push je Fahrer. Ein Vorschlag, keine Optimierung: Fairness über die Woche und Wunschzeiten am Rand zählen nicht.

**D-138 Stundenzettel je Fahrer und Monat.** Unter den Tagesberichten gibt es für den gewählten Monat einen Stundenzettel je Fahrer als CSV und als Druckseite (eine A4-Seite je Fahrer, mit den Druckstilen der Monatsabrechnung D-124): Tage gefahren, Stunden geplant (bestätigte, nicht abgesagte Schichten) und gefahren, später gestartet, nicht erschienen, zugestellt, Verdienst nach App-Tarif inklusive Trinkgeld, davon Trinkgeld, bar kassiert und abgegeben, darunter die Tage. Alles aus den Tagesberichten, Fahrer nach Vorname, Tage ohne Bericht fehlen. „Grundlage für die Lohnabrechnung, keine Lohnabrechnung“: Steuern, Sozialabgaben und Zuschläge rechnet Liefo nicht.

**D-139 Wiederkehrende Wünsche.** In der Fahrer-App unter „Jede Woche gleich“ legt ein Fahrer je Wochentag ein Fenster fest („jeden Mittwoch 11–15“, Tabelle `wish_patterns`, `/driver/patterns`, `/driver/pattern`). Beim Speichern trägt die Function den Wunsch sofort für die passenden Tage der nächsten 7 Tage ein; danach legt die tägliche Aufräumung (`liefo_retention`) jeden Tag den Wunsch für in 7 Tagen an, beides nur, wo der Fahrer für den Tag noch nichts eingetragen hat. Löschen beendet die Regel, schon angelegte Wünsche bleiben und lassen sich einzeln löschen. Der Schichtplan listet die Regeln unter „Regelmäßige Wünsche“.

**D-140 Push an Fahrer prüfen.** Bestätigungen, Erinnerungen, Tausch und Quittungen kommen nur an Fahrer mit eingeschalteten Benachrichtigungen. Der Schichtplan zeigt unter „Push an Fahrer“, wie viele Handys je Fahrer registriert sind (`/console/driver-devices`, nur Anzahlen), und schickt auf Knopfdruck „Liefo-Test“ an alle Handys eines Fahrers (`/console/driver-test-push`, 404 `no_device` ohne Handy). Statt einer Testschicht, die die Simulation sonst als echte Schicht starten würde (D-129).

**D-141 Einrichtungs-Checkliste.** Oben im Reiter „Live“ steht „Einrichtung: 4 von 7 erledigt“, aufklappbar mit je einem ✓ oder ✕ und dem nächsten Schritt: Datenbank aktuell, Web Push eingerichtet, Alarm-Handy gekoppelt, Fahrer bekommen Push (wie viele von allen), feste Keys für Kasse oder Tablet, Selbsttest (D-106) beantwortet, Tagesbericht höchstens zwei Tage alt. Eine Abfrage `/console/setup` je Live-Start liefert alles und ersetzt `/console/schema` in der Konsole; der Kasten für eine fehlende Migration (D-136) kommt aus derselben Antwort.

**D-142 Abwesenheit.** In der Fahrer-App unter „Nicht da (z. B. Urlaub)“ trägt ein Fahrer Von–bis ein (ab heute, höchstens 60 Tage am Stück, Tabelle `driver_absences`, `/driver/absences`, `/driver/absence`). In der Zeit legt die Wochenregel (D-139, beim Speichern und in der täglichen Aufräumung) keine Wünsche an, die 18-Uhr-Frage (D-125) und „um Einspringen bitten“ (D-117) lassen ihn aus; einen einzelnen Wunsch kann er trotzdem eintragen, wenn sich etwas ändert. Offene Wünsche in der Zeit werden gelöscht; bestätigte Schichten bleiben und werden genannt, absagen oder tauschen muss der Fahrer selbst, damit die Disposition es mitbekommt. Der Schichtplan zeigt „Abwesend: Ida 20.12.–27.12.“. Kein Grund wird abgefragt oder gespeichert.

**D-143 Mein Monat in der Fahrer-App.** „Mein Monat“ zeigt dem Fahrer dieselben Zahlen wie der Stundenzettel der Disposition (D-138), nur seine: Stunden gefahren und geplant, Tage, zugestellt, Verdienst nach App-Tarif mit Trinkgeld, bar kassiert und abgegeben, später gestartet und nicht erschienen, darunter die Tage; dieser oder der Vormonat. `/driver/month` gibt nur die eigenen Zeilen der Tagesberichte heraus (über `driverId`, also ab 09.12.).

**D-144 Wochenstunden und Fairness im Vorschlag.** Der Fahrer kann unter „Jede Woche gleich“ „höchstens X Stunden pro Woche“ wählen (`driver_prefs`, `/driver/prefs`). Der Schichtplan bekommt dazu die bestätigten Minuten dieser Woche vor heute aus den Tagesberichten (`past_week_minutes`, Wünsche sind dann schon gelöscht) und zählt den Rest aus dem Plan, Montag bis Sonntag. „Vorschlag für morgen“ (D-137) nimmt bei gleich vielen gefüllten Stunden zuerst den Fahrer mit weniger Wochenstunden, schlägt niemanden über seiner Grenze vor (genannt als „über den gewünschten Wochenstunden“) und zeigt je Vorschlag „Woche bisher 8 h“; beim Bestätigen von Hand warnt die Zeile. Fairness über mehrere Wochen und gesetzliche Höchstarbeitszeiten prüft Liefo nicht.

**D-145 18-Uhr-Meldung an die Disposition.** Die 18-Uhr-Prüfung (D-125) meldet zusätzlich den Alarm-Handys, welche Stunden morgen noch zu wenige bestätigte Fahrer haben und wie viele offene Wünsche dort passen („2 offene Wünsche passen: Reiter „Live“ → Schichtplan → „Vorschlag für morgen““). Sie läuft dafür auch, wenn nur Alarm-Handys und keine Fahrer-Handys registriert sind (`liefo_watch`). Bestätigt wird weiter nur in der Konsole.

**D-146 Offene Schicht ausschreiben.** Unter „Schicht ausschreiben“ im Schichtplan legt die Disposition Tag und Zeit fest, wahlweise „erst nach Freigabe“ (Tabelle `open_shifts`, `/console/open-shift`). Alle Fahrer ohne Schicht an dem Tag und nicht abwesend (D-142) bekommen einen Push und sehen sie in der App unter „Von der Disposition ausgeschrieben“. Ohne Freigabe bekommt sie, wer zuerst „Übernehmen“ tippt (`/driver/open-take`, nur ein Fahrer gewinnt, die Zeile ändert sich nur, solange niemand sie hat); sie wird sofort eine bestätigte Schicht, die Alarm-Handys hören davon. Mit Freigabe wartet der Fahrer, bis die Disposition freigibt oder ablehnt (`/console/open-shift-approve`; abgelehnt ist sie wieder offen). Zurückziehen geht jederzeit (`/console/open-shift-close`). „Lücke ausschreiben“ im Vorschlag (D-137) füllt das Formular mit der ersten fehlenden Stundenspanne; die 18-Uhr-Meldung (D-145) weist darauf hin, wenn kein Wunsch passt.

**D-147 „Gesehen“ für bestätigte Schichten.** Der Fahrer tippt bei einer bestätigten Schicht „Gesehen“ (`/driver/shift-seen`, Spalte `shift_wishes.seen_at`); der Schichtplan zeigt „gesehen Di., 18:05“ oder „noch nicht gesehen“. Jede neue Bestätigung (geänderte Zeit, Tausch, übernommene offene Schicht) setzt es zurück. Fehlt die Spalte noch, liest und schreibt die Function ohne sie weiter.

**D-148 Schichten in den Kalender.** „In den Kalender“ in der Fahrer-App lädt die bestätigten Schichten als iCalendar-Datei (`liefo-schichten.ics`) mit Erinnerung 30 Minuten vorher; Zeiten als UTC aus Berliner Zeit, je Tag eine feste UID, damit erneutes Importieren aktualisiert statt verdoppelt. Ohne Server und ohne Abo-Link: Absagen trägt der Kalender nicht von selbst aus, das steht in der Beschreibung.

**D-149 Stundenzettel vom Fahrer bestätigen.** Unter „Mein Monat“ (D-143) tippt der Fahrer „Stimmt so“ oder „Stimmt nicht“ mit Grund (`timesheet_acks`, `/driver/timesheet-ack`, dieser oder der Vormonat). Gespeichert werden dazu Verdienst und Minuten, die die Tagesberichte da zeigten; ändern sich die Zahlen später, steht beim Stundenzettel „seitdem geändert“. Ein Einwand geht an die Alarm-Handys. Die Konsole bekommt die Bestätigungen mit `/console/reports` und zeigt sie unter dem Stundenzettel, in der CSV-Spalte „vom Fahrer“ und auf der Druckseite.

**D-150 Schichtlänge und Ruhezeit.** Die Disposition stellt selbst ein, wie lang eine Schicht höchstens sein darf und wie viel Ruhe zwischen zwei Schichten mindestens liegt (`plan_settings`, `/console/plan-settings`, je „keine Vorgabe“ oder 4 bis 14 h). Beim Bestätigen warnt die Zeile („Schicht 10 h, eingestellt höchstens 8 h“, „nur 10 h Ruhe nach der Schicht am Di. bis 24:00“), der Vorschlag lässt solche Fahrer aus und nennt sie. Ruhe zählt zur bestätigten Schicht am Vortag und am Folgetag. Gesetzliche Werte stehen nicht im Code, wie bei der Verdienstgrenze (D-133).

Die Tabellen, die Spalte und die Aufräumung (offene Schichten nach ihrem Tag, Bestätigungen nach 13 Monaten) kommen mit `20261209000002_open_shifts_seen.sql` (mit D-151 bis D-155 erweitert, angewendet am 09.12. gegen 23:55). Ohne sie laden Schichtplan und Fahrer-App wie vorher, die neuen Knöpfe antworten mit 503 und der Checkliste (D-141) fehlt der Punkt „Datenbank aktuell“.

**D-151 Absage ausschreiben.** Bei einer vom Fahrer abgesagten Schicht steht im Schichtplan neben „Entfernen“ der Knopf „Ausschreiben“: die Schicht geht als offene Schicht ohne Freigabe an alle (D-146). Mit dem Schalter „Absage weniger als 24 h vorher“ (`plan_settings.auto_open_cancel`) macht die Function das beim Absagen selbst, ohne den absagenden Fahrer; die Alarm-Handys lesen „Automatisch ausgeschrieben, 2 Fahrer gefragt“. Eine Absage mehr als 24 h vorher bleibt der Disposition.

**D-152 Erinnerung zum Monatsanfang.** Am 1. um 12:00 ruft `liefo-watch` (einmal je Monat, `ops.monthAck`) `/cron/month-ack`: Jeder Fahrer mit Zeilen in den Tagesberichten des Vormonats, der ihn noch nicht bestätigt hat (D-149), bekommt einen Push mit Stunden und Verdienst nach App-Tarif; der Link öffnet „Mein Monat“ direkt mit dem Vormonat. In der Konsole steht beim Stundenzettel „Vom Fahrer bestätigt (2 von 3)“.

**D-153 Kalender-Abo.** Unter den Wünschen erzeugt „Kalender abonnieren“ einen Lese-Link je Fahrer (`/driver/calendar`, Tabelle `calendar_tokens`, gespeichert wird nur der Hash). Der Kalender holt `GET /calendar/<token>.ics` selbst (Abruf-Hinweis stündlich): bestätigte Schichten ab gestern mit denselben Termin-IDs wie die Datei (D-148), Absagen und zurückgenommene Schichten fallen heraus. Ein neuer Link ersetzt den alten, „Link sperren“ macht ihn ungültig; der Link liegt nur auf dem Handy. Kosten: ein Function-Aufruf je Abruf, bei 18 Fahrern und stündlichem Abruf etwa 13 000 im Monat.

**D-154 Automatisch ausschreiben um 18 Uhr.** Mit dem Schalter „um 18 Uhr fehlende Stunden für morgen, wenn kein Wunsch passt“ (`plan_settings.auto_open_evening`) schreibt die 18-Uhr-Prüfung (D-145) die Spannen ohne genug bestätigte Fahrer selbst aus, höchstens drei, ohne Freigabe und nicht doppelt zu einer schon offenen Schicht. Die Fahrer bekommen dann den Push der offenen Schicht statt der allgemeinen Frage (D-125). Passt ein offener Wunsch, bleibt es beim Hinweis auf den Vorschlag (D-137).

**D-155 Pausen im Stundenzettel.** Der Tagesbericht schreibt je Fahrer die Pausenminuten (`breakMin`). Die Engine merkt sich Pausen nur für die aktuelle Schicht eines Fahrers (D-59, unverändert), daher zählt bei mehreren Schichten am Tag nur die letzte. Stundenzettel (D-138) und „Mein Monat“ (D-143) zeigen Pausen und Stunden ohne Pausen, die CSV hat die Spalte „Pausen Std.“; Berichte vor dem 10.12. zählen als ohne Pause.

**D-156 Mehrere Schichten auf einmal absagen.** Trägt ein Fahrer eine Abwesenheit ein (D-142) und liegen bestätigte Schichten darin, steht darunter ein Grundfeld und „Alle 2 absagen“ (`/driver/shift-cancel-many` mit `days` und `reason`, höchstens 31 Tage). Jede Schicht wird wie eine einzelne Absage behandelt (D-126), samt automatischem Ausschreiben bei weniger als 24 h (D-151); die Alarm-Handys bekommen eine Nachricht für alle statt einer je Schicht. Hat eine schon begonnen, wird keine abgesagt (409).

**D-157 Zuschlag für offene Schichten.** Beim Ausschreiben (D-146) wählt die Disposition „ohne Zuschlag“ oder +2 € bis +20 € (`open_shifts.bonus_cents`, 0 bis 100 €, in 50-Cent-Schritten). Der Push nennt ihn („5,00 € Zuschlag“), die Fahrer-App zeigt ihn bei der offenen und danach bei der bestätigten Schicht (`shift_wishes.bonus_cents`), auch nach einem Tausch (D-130). Der Tagesbericht trägt ihn in `shiftPlan` mit; Stundenzettel (D-138, Spalte „Zuschläge EUR“ am Ende der CSV, Zeile auf der Druckseite) und „Mein Monat“ zählen ihn nur für Schichten, die gefahren wurden, nicht für abgesagte oder verpasste. Ein fester Betrag der Disposition zusätzlich zum App-Tarif, keine Lohnzuschläge für Nacht oder Sonntag.

**D-158 Wochenplan als Aushang.** „Wochenplan drucken“ im Schichtplan öffnet den Druckdialog mit einer A4-Seite quer: je Fahrer mit bestätigter Schicht eine Zeile, je Tag (heute und die sechs folgenden) eine Spalte mit der Zeit, rechts die Wochenstunden, darunter „Fahrer im Dienst“ je Tag und die noch offenen Schichten. Abgesagte Schichten fehlen; es gilt, was in der App steht. Ohne neue Route, aus dem geladenen Plan.

**D-159 „Heute noch frei“.** Ein Fahrer meldet in der App „heute noch frei bis 22:00“ (`driver_free`, `/driver/free`, nur für heute, halbstündlich bis 24:00, „Zurücknehmen“ löscht es; die Aufräumung entfernt alte Tage). Der Schichtplan zeigt „Heute noch frei: Ida bis 22:00“. „Um Einspringen bitten“ (D-117) und der Überlast-Alarm (D-114) fragen zuerst nur diese Fahrer, solange ihre Zeit nicht vorbei ist; ist niemand frei gemeldet, wie bisher alle außer Dienst.

**D-160 Tausch ohne Freigabe.** Mit dem Schalter „Tausch freigeben, wenn keine Grenze im Weg ist“ (`plan_settings.auto_swap`) gibt die Function einen Tausch (D-130) selbst frei, sobald ein Kollege ihn übernehmen will: nur wenn beim Übernehmenden keine Verdienstgrenze eingetragen ist (D-133, die Hochrechnung bleibt in der Konsole), die Woche seine gewünschten Stunden nicht übersteigt (D-144, mit den Tagesberichten dieser Woche) und Schichtlänge und Ruhezeit passen (D-150). Beide Fahrer bekommen den Push wie bei einer Freigabe von Hand, die Alarm-Handys lesen „Tausch automatisch freigegeben“. Sonst wartet der Tausch wie bisher, und die Alarm-Nachricht nennt, was im Weg ist.

Die Spalten und die Tabelle kommen mit `20261210000001_bonus_free_swap.sql` (bis 11.12. noch nicht angewendet; mit D-161, D-166 bis D-168, D-170 bis D-174, D-176 bis D-179, D-181, D-183 bis D-185, D-187, D-190, D-192 bis D-194, D-196, D-198 bis D-200, D-202, D-204, D-207, D-211 bis D-213, D-219, D-220, D-226, D-229, D-231, D-232, D-234 bis D-238, D-241, D-242, D-244, D-246, D-248, D-250, D-252, D-256 bis D-259, D-263 bis D-266, D-269, D-275, D-277 bis D-279, D-281, D-282, D-286, D-287, D-294, D-297, D-303, D-310, D-318 und D-330 erweitert). Ohne sie bleibt alles wie vorher: Die Function liest und schreibt ohne die fehlenden Spalten weiter (fehlt eine, versucht sie es einmal ohne sie), Zuschläge sind 0, „Heute noch frei“ und `/driver/free` antworten mit 503, der Tausch-Schalter speichert nicht, kein Zuschlag steigt, und der Checkliste (D-141) fehlt „Datenbank aktuell“.

**D-161 Steigender Zuschlag.** Beim Ausschreiben (D-146, D-157) wählt die Disposition zusätzlich „steigt alle 2 h um 1 bis 5 €“ und „bis“ einen Höchstbetrag über dem Anfangszuschlag (`open_shifts.bonus_step_cents`, `bonus_max_cents`, `bonus_raised_at`). `liefo-watch` ruft zwischen 10 und 22 Uhr `/cron/open-shifts` (seit D-167; vorher `/cron/bonus-up`, bleibt als zweiter Name), sobald eine offene Schicht, die niemand übernommen hat, seit 2 Stunden nicht gestiegen ist und noch mehr als 30 Minuten bis zum Beginn hat; die Function erhöht um die Stufe, höchstens bis zum Höchstbetrag, und schickt den Fahrern ohne Schicht an dem Tag den Push erneut („jetzt 5,00 € Zuschlag“, gleicher Tag-Schlüssel, ersetzt den alten). Der Schichtplan zeigt „steigt bis 10,00 €“. Nachts steigt nichts.

**D-162 Wie letzte Woche.** Der Schichtplan bekommt `last_week`: für heute und die sechs folgenden Tage die Schichten desselben Wochentags vor einer Woche aus den Tagesberichten (nicht abgesagte), nur für Fahrer ohne Eintrag an dem Tag und nicht abwesend, heute nur, was noch nicht begonnen hat. „Wie letzte Woche“ listet sie mit Häkchen; „Ausgewählte einteilen“ ruft je Zeile `/console/shift-assign`: eine bestätigte Schicht ohne Wunsch, mit Push „eingeteilt von der Disposition; passt es nicht, absagen oder tauschen“. Abgelehnt wird mit 409, wenn der Fahrer abwesend ist oder an dem Tag schon einen Wunsch oder eine Schicht hat; stehen Verdienstgrenze, Wochenstunden, Schichtlänge oder Ruhezeit im Weg (dieselbe Prüfung wie D-160), nennt die Zeile es und „Trotzdem einteilen“ schickt `force`. Gestern fehlt, solange der Tagesbericht noch nicht geschrieben ist.

**D-163 Zuverlässigkeit je Fahrer.** Der Schichtplan bekommt `reliability`: je Fahrer die bestätigten Schichten der letzten 30 Tage aus den Tagesberichten, davon später gestartet (mehr als 5 min nach Beginn, D-132), nicht gestartet und abgesagt. Unter dem Namen steht nur, was nicht wie geplant lief („1× später · 1× nicht da“), alles im Tooltip. Der Vorschlag (D-137) nimmt bei gleich vielen gefüllten Stunden und gleichen Wochenstunden zuerst den Fahrer mit dem kleineren Anteil verpasster und abgesagter Schichten; unter drei Schichten zählt der Anteil nicht. Keine Bewertung und kein Ranking, nur Zahlen der Disposition.

**D-164 Knöpfe im Push.** Pushes können bis zu zwei Knöpfe tragen; der Service Worker öffnet je Knopf einen eigenen Link, in einem offenen Tab der Fahrer-App ohne Neuladen. Der Push einer offenen Schicht und der des steigenden Zuschlags haben „Übernehmen“ (mit Freigabe „Zusagen“, Link `&take=<id>`), die Bitte um Einspringen (D-117) hat „Später, frei bis 22:00“ (`&free=1320`, nach 21:30 bis 24:00, D-159). Die App führt den Link nach dem Öffnen einmal aus, zeigt das Ergebnis und nimmt ihn aus der Adresse. Knöpfe zeigen Chrome und Edge auf Android und dem Rechner; auf dem iPhone öffnet ein Tipp auf den Push wie bisher die App.

**D-165 Wochenplan als Link.** Unter „Wochenplan als Link“ erzeugt die Disposition einen Lese-Link für die Fahrer-Gruppe (`/console/plan-link`, nur der Hash liegt im Betriebszustand `ops.planLink`; ein neuer Link sperrt den alten, „Link sperren“ alle). `GET /plan/<token>` liefert die bestätigten Schichten von heute und den sechs folgenden Tagen mit Vornamen, Fahrer-IDs durch Zeilennummern ersetzt, und die offenen Schichten ohne Übernehmenden mit Zuschlag; `#/week?t=…` zeigt sie wie den Aushang (D-158), ohne Anmeldung und ohne Knöpfe. Wer den Link hat, sieht die Vornamen und Zeiten, so wie auf dem Aushang an der Wand. Ein Function-Aufruf je Öffnen, 5 Minuten im Browser zwischengespeichert.

**D-166 Tagesbericht ohne Aufruf.** Bisher schrieb nur ein Lauf einen Tagesbericht, der wegen eines Aufrufs startete, und nur für Tage mit Bestellungen; seit dem 01.12. entstand deshalb keiner. `liefo_tick` startet jetzt auch, wenn der Live-Tag von vor heute ist, ab 4:05 (solange kein Browser arbeitet oder in seiner Nachtruhe ist); der Lauf schließt den Tag wie bisher und beginnt heute. Ein Tag ohne Bestellungen wird mit `empty: true` und ohne Stunden geschickt (Browser und Server, `reportToStore`); die Function behält ihn nur, wenn an dem Tag Schichten bestätigt waren (für D-132, D-162, D-163), und der Bedarf aus echten Tagen (D-121) zählt ihn nicht, weil die Stunden fehlen.

**D-167 Unbesetzte Ausschreibung zurückziehen.** Hat 30 Minuten vor Beginn niemand eine offene Schicht übernommen, schließt `/cron/open-shifts` sie (aus der App weg) und meldet den Alarm-Handys „Schicht unbesetzt: heute 18:00–21:00 … selbst einteilen oder um Einspringen bitten“. `liefo-watch` ruft dafür auch nachts; eine zugesagte, die noch auf Freigabe wartet, bleibt.

**D-168 Lange Schicht teilen.** Mit dem Schalter „lange Schichten (ab 5 h) nach 4 h ohne Übernahme in zwei Hälften teilen“ (`plan_settings.auto_split`) schließt `/cron/open-shifts` zwischen 10 und 22 Uhr eine offene Schicht ab 5 Stunden, die seit 4 Stunden niemand übernommen hat und die frühestens in einer Stunde beginnt, und schreibt zwei Hälften auf volle halbe Stunden aus (`split_from`, Zuschlag und Steigerung übernommen). Ein Push nennt beide Hälften, mit je einem Knopf zum Übernehmen (D-164). Eine Hälfte wird nicht weiter geteilt; im Schichtplan steht „Hälfte“.

**D-169 Pünktlichkeit im Vergleich.** „Mein Monat“ zeigt „pünktlich gestartet 8 von 9 (89 %) · Team 82 %“: bestätigte, nicht abgesagte Schichten des Monats aus den Tagesberichten, pünktlich heißt höchstens 5 Minuten nach Beginn gestartet (D-132). Den Teamwert gibt `/driver/month` nur, wenn mindestens drei Fahrer Schichten hatten, und nur als Summe, ohne Namen.

**D-170 Standardwoche.** Unter „Standardwoche“ hält die Disposition fest, wer an welchem Wochentag wann fährt (`plan_template`, je Wochentag und Fahrer eine Schicht, `/console/template` speichert die ganze Liste): einzeln hinzufügen und entfernen oder „Diese Woche übernehmen“ aus den bestätigten Schichten der 7 Tage. Der Schichtplan bekommt `template_week`, nach denselben Regeln wie D-162; der Kasten „Wie die Standardwoche“ teilt per `/console/shift-assign` ein, ein Schalter wechselt zu „letzte Woche“. Die Standardwoche ist ein Angebot zum Einteilen, keine automatische Einteilung.

**D-171 Bedarf von Hand.** Unter „Bedarf von Hand“ trägt die Disposition je Wochentag und Stunde (11 bis 22 Uhr) ein, wie viele Fahrer nötig sind (`plan_settings.need_profile`, `/console/need-profile`, ganze Zahlen 0 bis 30, null entfernt), vorbelegt mit dem Standardprofil der Simulation. Solange keine drei Tagesberichte mit Stunden da sind, gilt er statt des Standardprofils (`needFor` in `plan.ts`, Grundlage `manual`), und zwar überall, wo bisher ein Bedarf aus Berichten nötig war: Wochenraster (mit ✎), „Morgen“, Vorschlag, 18-Uhr-Erinnerung und -Ausschreibung (D-125, D-145, D-154) und Sonntagsvorschau (D-174). Ab drei Berichten zählt wieder der Median.

**D-172 Einteilung zurückgeben.** Eine Schicht, die die Disposition ohne Wunsch eingeteilt hat (D-162, D-170, `shift_wishes.assigned_at`), zeigt die Fahrer-App als „eingeteilt von der Disposition“ und bis 12 Stunden vor Beginn mit „Zurückgeben“ (`/driver/shift-return`, ohne Grund). Liefo sagt sie dann ab („Einteilung zurückgegeben“), schreibt sie sofort an alle anderen aus (D-146) und meldet es den Alarm-Handys. Eigene Wünsche gibt man nicht zurück, man sagt sie mit Grund ab (D-126); später als 12 Stunden vorher ebenso. Ein neuer Wunsch oder ein Tausch setzt die Markierung zurück.

**D-173 Knöpfe am Alarm-Handy.** Alarm-Pushes können bis zu zwei Knöpfe tragen (D-164). Jeder ist ein Einmal-Link `#/alarm?act=…` für 2 Stunden; gespeichert ist nur sein Hash (`alarm_actions`), und `/alarm/act` führt ihn genau einmal aus. „Schicht unbesetzt“ (D-167) hat „Um Einspringen bitten“ (D-117, mit Sperrzeit), „Fahrer nicht erschienen“ (D-131) bei einem fehlenden Fahrer „Rest ab 15:00 ausschreiben“ (ohne ihn, mindestens 1 Stunde). Die Alarm-Seite zeigt das Ergebnis und nimmt den Link aus der Adresse. Ohne die Tabelle kommen die Pushes ohne Knöpfe.

**D-174 Sonntagsvorschau.** Sonntag 18:00 bekommen die Alarm-Handys einmal (`ops.weekPreview`, `/cron/week-preview`): für die nächsten sechs Tage (Montag bis Samstag, so weit reicht das Einteilen) die bestätigten Schichten, die Fahrerstunden ohne bestätigten Fahrer und an wie vielen Tagen, nach Bedarf aus Berichten oder von Hand, und wie viele Schichten die Standardwoche (D-170) einteilen würde. Ohne Bedarf nur die Schichten.

**D-175 Stunden je Fahrer im Monat.** Der Schichtplan bekommt `month_minutes`: je Fahrer die gefahrenen Minuten dieses Monats aus den Tagesberichten und die noch kommenden aus bestätigten Schichten ab heute. „Stunden diesen Monat“ listet sie, wenigste zuerst, „wenig“ unter der Hälfte des Schnitts. Der Vorschlag (D-137) nimmt bei gleich vielen gefüllten Stunden und gleichen Wochenstunden zuerst, wer im Monat weniger hat, noch vor der Zuverlässigkeit (D-163).

**D-176 Standardwoche per Knopf.** Die Sonntagsvorschau (D-174) trägt, wenn die Standardwoche (D-170) etwas einteilen würde, den Knopf „Standardwoche einteilen“ (Alarm-Aktion `template` mit den sechs Tagen, D-173). Ein Tipp teilt jede dieser Schichten ein, der nichts im Weg steht (Verdienstgrenze, Wochenstunden, Schichtlänge, Ruhezeit, dieselben Regeln wie beim Tausch ohne Freigabe, D-160), wie „Einteilen“ in der Konsole (D-162, Fahrer bekommen den Push, die Schicht ist „eingeteilt von der Disposition“). Die Antwort auf der Alarm-Seite zählt die eingeteilten Schichten und nennt die übrigen mit dem Hindernis („Can Di., 15.12. (Schichtlänge)“); die entscheidet die Disposition in der Konsole.

**D-177 Warnung 2 Stunden vorher mit Zuschlag-Knopf.** Hat 2 Stunden vor Beginn niemand eine offene Schicht von heute übernommen und ist sie seit mindestens 30 Minuten draußen, meldet `/cron/open-shifts` den Alarm-Handys einmal „Schicht noch offen … Beginn in 95 min“ (`open_shifts.warned_at`; `liefo-watch` ruft dafür, auch außerhalb 10 bis 22 Uhr). Der Knopf „Zuschlag +5 €“ (Alarm-Aktion `bonus`) erhöht den Zuschlag um 5 €, höchstens auf den eingestellten Höchstbetrag der Schicht oder 20 €, und schickt den Fahrern ohne Schicht „mehr Zuschlag“ wie D-161. Bei „Schicht unbesetzt“ (D-167, 30 Minuten vorher) gibt es diesen Knopf nicht: Die Schicht ist dann schon zurückgezogen und würde mit Zuschlag sofort wieder zurückgezogen. Ohne die Spalte gibt es keine Warnung, weil sie nicht markiert werden könnte.

**D-178 Einspringen in zwei Wellen.** Die Bitte um Einspringen (D-117, Konsole, Überlast-Alarm, Nichterscheinen, Alarm-Knopf) geht zuerst an die Fahrer, die heute noch frei gemeldet sind (D-159), sonst ab vier Fahrern an die Hälfte mit den wenigsten Stunden in diesem Monat (D-175, gefahren plus bestätigt). Die übrigen hält `ops.callWave` fest; `liefo-watch` ruft 5 Minuten später `/cron/call-wave`, das sie fragt, außer einer aus der ersten Welle hat inzwischen eine Schicht gestartet. Die Meldung sagt es: „3 Fahrer gefragt (zuerst die mit den wenigsten Stunden im Monat) … Die anderen 2 in 5 min, falls bis dahin niemand startet“. Bisher wurden frei Gemeldete allein gefragt und die anderen nie; jetzt kommen die anderen nach 5 Minuten. Solange die Migration fehlt (die zweite Welle braucht `liefo-watch`), fragt Liefo wie bisher alle auf einmal (frei Gemeldete allein).

**D-179 Rückgaben zählen und begrenzen.** Zwei Rückgaben (D-172) je Fahrer und Monat gehen ohne Rückfrage; gezählt nach dem Monat der Schicht, vor heute aus den Tagesberichten (`shiftPlan[].returned`), ab heute aus den Wünschen. Ab der dritten wird die Rückgabe eine Bitte (`shift_wishes.return_asked_at`): Die Schicht bleibt beim Fahrer, die App zeigt „Rückgabe erbeten … die Disposition entscheidet“, die Alarm-Handys bekommen „Rückgabe erbeten“ mit dem Knopf „Rückgabe freigeben“ (Alarm-Aktion `return`), der Schichtplan „möchte zurückgeben“ mit „Freigeben“ und „Ablehnen“ (`/console/shift-return-decide`). Freigegeben: abgesagt und ausgeschrieben wie D-172; abgelehnt: bleibt; der Fahrer bekommt jeweils einen Push. In der Zuverlässigkeit (D-163) stehen Rückgaben für sich („1× zurückgegeben“), nicht als Schicht und nicht als Absage, und verschieben den Vorschlag nicht.

**D-180 Bedarf von Hand gegen gemessen.** Der Schichtplan bekommt `need_measured`: den Bedarf aus den Tagesberichten je Wochentag (wie D-121, `measuredProfile` in `plan.ts`) und aus wie vielen Berichten. Unter „Bedarf von Hand“ steht dann, in wie vielen Stunden der Woche beide abweichen und um wie viele Fahrerstunden, und unter jedem abweichenden Feld der gemessene Wert (▲/▼). „Gemessenen Bedarf übernehmen“ füllt die Felder damit. Der neue Schalter „Vorrang: auch gelten, wenn Tagesberichte da sind“ speichert `need_profile.use = "always"`; dann gilt der Bedarf von Hand vor dem gemessenen (`needFor`), etwa für Feiertage oder Aktionen, für Wochenraster, Vorschlag, 18-Uhr-Erinnerung und Sonntagsvorschau. Ohne Vorrang bleibt es wie D-171: von Hand nur, solange drei Berichte fehlen. Keine Tabellenänderung, die Einstellung liegt im vorhandenen jsonb.

**D-181 Lücken per Knopf.** Fehlen in der Sonntagsvorschau (D-174) Fahrerstunden, trägt sie zusätzlich den Knopf „Lücken ausschreiben“ (Alarm-Aktion `gaps`, neben „Standardwoche einteilen“; der Text rät, erst einzuteilen). Ein Tipp schreibt je Tag (ab morgen, so weit eingeteilt werden kann) die zusammenhängenden Stunden aus, in denen bestätigte Schichten und offene Wünsche unter dem Bedarf bleiben, höchstens drei je Tag und keine, die eine offene Schicht schon überdeckt (dieselbe Zerlegung wie D-154, `hourRuns`). Offene Wünsche zählen mit, weil die Disposition sie bestätigen kann; die Antwort nennt die ausgeschriebenen Schichten.

**D-182 Sondertage.** Unter „Bedarf von Hand“ legt die Disposition einen Tag an (Datum, Faktor × 1 bis × 2 auf den Bedarf dieses Wochentags: gemessen, sonst von Hand, sonst Standardprofil), passt die Stunden an und speichert. Der Tag liegt im vorhandenen `need_profile` unter seinem Datum („2026-12-31“: 12 Werte); `needFor` nimmt ihn vor allem anderen (Grundlage `special`, ★ im Wochenraster), auch für Vorschlag, 18-Uhr-Erinnerung und Sonntagsvorschau. Erlaubt ab heute bis ein Jahr voraus; vergangene fallen beim nächsten Speichern weg. „Entfernen“ beim Wochenbedarf lässt die Sondertage stehen. Keine Tabellenänderung.

**D-183 Offene Schichten in zwei Wellen.** Eine offene Schicht, die mehr als 3 Stunden voraus liegt, geht bei mindestens vier Fahrern ohne Schicht zuerst an die Hälfte mit den wenigsten Stunden im Monat (wie D-178), die anderen bekommen sie 30 Minuten später (`open_shifts.wave_due_at`, `wave_skip` mit den schon Gefragten und den Ausgeschlossenen wie bei D-151/D-172; `liefo-watch` ruft dafür `/cron/open-shifts`). Gilt für jedes Ausschreiben (Konsole, Absage, Rückgabe, 18-Uhr-Lücken, Lücken-Knopf). Steigt der Zuschlag vorher (D-161, D-177), hören es ohnehin alle. Ohne Migration wie bisher alle auf einmal; kurzfristige Schichten immer.

**D-184 Mindeststunden je Fahrer.** In der Fahrer-App steht neben „höchstens … Stunden pro Woche“ (D-144) „gern mindestens …“ (`driver_prefs.min_week_min`, `/driver/prefs` ändert nur die gesendeten Felder, mindestens nicht über höchstens). Der Vorschlag (D-137) nimmt zuerst, wer in dieser Woche noch unter seinem Mindestwert liegt, und zeigt „will mindestens 12 h“; erreicht, zählt die Reihenfolge wie bisher. Ohne die Spalte antwortet die Function 503 mit dem Migrationshinweis.

**D-185 Knopf-Verlauf.** Unter „Offline-Alarm aufs Handy“ listet „Knöpfe am Alarm-Handy (7 Tage)“ (`/console/alarm-log`) jeden verschickten Knopf: wann, welcher (Titel, `alarm_actions.title`), ob und wann getippt, sonst „offen“ oder „abgelaufen“, und was daraus wurde (`alarm_actions.result`, die Antwort der Alarm-Seite). So sehen mehrere Alarm-Handys und die Konsole, was schon erledigt ist.

**D-186 Feiertage als Sondertage.** Unter „Sondertage“ (D-182) stehen die Feiertage in Baden-Württemberg der nächsten 60 Tage als Knöpfe („+ Fr., 25.12. 1. Weihnachtstag“), dazu Heiligabend und Silvester als starke Abende (ausdrücklich als „kein Feiertag“ markiert). Ein Klick legt den Sondertag mit dem gewählten Faktor an; schon angelegte verschwinden aus der Liste. Die Daten rechnet die Konsole selbst (`ui/holidays.ts`, Ostern nach der Gaußschen Osterformel in der anonymen gregorianischen Form, davon Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag, Fronleichnam); kein externer Dienst, keine Tabellenänderung.

**D-187 Nacheinander fragen.** Beim Ausschreiben gibt es „nacheinander fragen“ (`/console/open-shift` mit `ask`, ab 2 Stunden vor Beginn): Liefo bietet die Schicht bis zu 5 Fahrern einzeln an, wer die wenigsten Stunden im Monat hat zuerst (D-175), je 20 Minuten (`open_shifts.ask_driver`, `ask_until`, `ask_queue`; die Gefragten in `wave_skip`). Der Gefragte sieht sie allein, oben, mit „Übernehmen“ und „Nein danke“ (auch als Knopf im Push, `&decline=`, `/driver/open-decline`); andere bekommen beim Übernehmen 409 `asked_other`. Nach „Nein danke“ sofort, nach 20 Minuten über `liefo-watch` → `/cron/open-shifts` der Nächste; ist niemand mehr da oder sind es weniger als 80 Minuten bis Beginn, geht sie an alle, die noch nichts gehört haben, wie eine gewöhnliche offene Schicht. Ohne die Spalten antwortet die Function mit 503 und dem Migrationshinweis.

**D-188 Wellen sichtbar, „Jetzt an alle“.** In der Liste der offenen Schichten steht „die anderen um 16:30“ (zweite Welle, D-183) oder „fragt gerade Mia bis 16:20, danach 3 weitere“ (D-187). „Jetzt an alle“ (`/console/open-shift-all`) schickt sofort an alle Fahrer ohne Schicht, die noch keinen Push dazu bekamen, und beendet Welle bzw. Reihenfolge.

**D-189 Meine Woche.** Die Fahrer-App zeigt, wenn der Fahrer Mindest- oder Höchststunden angegeben hat (D-144, D-184), „Meine Woche: 8 h · gern mindestens 12 h · höchstens 20 h – noch 4 h bis zu deinem Mindestwert“ mit einem Balken (gefahren aus den Tagesberichten, ab heute bestätigte Schichten; `week` in den Fahrer-Wünschen). Offene Schichten stehen sortiert: die ihm allein angebotene zuerst, dann die, die in die Woche passen (`fits`: innerhalb seiner Höchststunden in der Woche der Schicht), zuletzt die übrigen mit „über deinen 20 h pro Woche“. Übernehmen bleibt möglich; die Grenze ist sein Wunsch, keine Sperre.

**D-190 Knopf-Link je Alarm-Handy.** Jedes Alarm-Handy bekommt eigene Einmal-Links (`alarm_actions.phone`), die Kopien eines Knopfs hängen über `grp` zusammen. Getippt wird der Knopf auf allen Handys zugleich verbraucht: Die Function markiert die ganze Gruppe in einer Anweisung, und nur wer markiert, handelt; das zweite Handy bekommt „schon benutzt“. Der Knopf-Verlauf (D-185) zeigt je Knopf einen Eintrag mit „· Tablet Küche (2 Handys)“ (`used_by`).

**D-191 Fahrer für Sondertage fragen.** Unter den Sondertagen (D-182) steht für jeden gespeicherten Tag ab morgen bis 60 Tage voraus „★ Do., 24.12. fragen“ mit der Zahl der Wünsche für den Tag. Der Knopf (`/console/special-ask`) schickt allen Fahrern ohne Wunsch an dem Tag, die nicht abwesend sind, „Wer kann am Do., 24.12.?“ mit dem Zuschlag aus D-192, höchstens alle 12 Stunden je Tag (`ops.specialAsk`, sonst 409 `cooldown`). Der Push öffnet die Wünsche mit dem Tag vorgewählt (`&day=`). Für Sondertage nimmt `/driver/wish` Wünsche bis 60 Tage voraus an (sonst 7 Tage); die Fahrer-App listet sie mit ★ und dem Namen des Feiertags (`special_days` in den Fahrer-Wünschen). Keine Tabellenänderung.

**D-192 Zuschlag an Sondertagen.** „an Sondertagen +10,00 € Zuschlag“ (`plan_settings.special_bonus_cents`, ganze Euro bis 20 €) gilt für Schichten, die Liefo an einem Sondertag selbst ausschreibt: Absage (D-151), Rückgabe (D-172), 18-Uhr-Lücken (D-154), Lücken-Knopf (D-181), Rest einer Schicht (D-173). Schreibt die Disposition selbst aus, gilt ihr Zuschlag; das Formular schlägt an einem Sondertag den eingestellten vor (★ am Tag). Ohne die Spalte 0 €.

**D-193 Automatisch nacheinander fragen.** Mit „dabei nacheinander fragen statt an alle“ (`plan_settings.auto_ask`) gehen eine Absage unter 24 h (D-151) und die 18-Uhr-Lücken (D-154) an einen Fahrer nach dem anderen (D-187) statt an alle, solange bis Beginn mindestens 2 Stunden bleiben; kurzfristiger an alle wie bisher. Ohne die Spalten von D-187 wie bisher.

**D-194 Erinnerung an nicht angesehene Schichten.** Ist eine bestätigte Schicht 12 Stunden nach der Bestätigung noch nicht „gesehen“ (D-147) und hat nicht begonnen, bekommt der Fahrer einmal einen Push „Schicht noch nicht angesehen“, nur zwischen 9 und 21 Uhr (`shift_wishes.seen_reminded_at`, `/cron/shift-reminders`, von `liefo-watch` gerufen). Der Schichtplan zeigt „· noch nicht gesehen · erinnert Mi., 09:10“. Eine neue Bestätigung setzt die Erinnerung zurück. Ohne die Spalte keine Erinnerung.

**D-195 Reihenfolge beim Nacheinander-Fragen.** Beim Nacheinander-Fragen (D-187) kommen für eine Schicht von heute zuerst die Fahrer, die heute bis nach dem Beginn frei gemeldet sind (D-159), dann wie bisher die wenigsten Stunden im Monat; bei gleichen Stunden zuerst, wer in den letzten 30 Tagen anteilig weniger Schichten verpasst oder abgesagt hat (D-163). Dieselbe Reihenfolge gilt für die erste Welle (D-178, D-183), dort ohne die frei Gemeldeten, weil D-178 sie schon vorzieht.

**D-196 Sondertage selbst abfragen.** Mit „selbst fragen“ unter den Sondertagen (`plan_settings.special_auto_ask`) fragt Liefo bei der 18-Uhr-Prüfung (`/cron/wish-reminder`, läuft ohnehin täglich) den ersten Sondertag 2 bis 14 Tage voraus, dessen Wünsche und Schichten den Bedarf nicht decken, wie der Knopf aus D-191; der Push nennt die fehlenden Stunden („es fehlen vor allem 18–21 Uhr“). Je Tag nur einmal von selbst (`ops.specialAuto`), nicht innerhalb von 12 Stunden nach einer Frage, und höchstens ein Tag je Abend, damit die Fahrer nicht vier Pushes auf einmal bekommen. Morgen fragt wie bisher die 18-Uhr-Erinnerung (D-125).

**D-197 Sondertage auf einen Blick.** Unter den Sondertagen steht je Tag von heute bis 60 Tage voraus eine Zeile: Wünsche, „gedeckt“ oder „fehlt 18–21 Uhr“ (offene Wünsche und bestätigte Schichten gegen den Bedarf des Tages, gezählt wie in der Function: wer die halbe Stunde abdeckt), der Zuschlag (D-198) und „fragen“ (D-191, ab morgen). Die Konsole rechnet es aus dem Schichtplan, keine neue Route.

**D-198 Zuschlag je Sondertag.** Je Sondertag lässt sich ein eigener Zuschlag wählen („+20,00 € an diesem Tag“ oder „an diesem Tag ohne“), sonst gilt der für alle (D-192). Gespeichert in `plan_settings.special_bonus_days` (`/console/special-bonus`, ganze Euro bis 20 €, null zurück auf den für alle; vergangene und nicht mehr angelegte Tage fallen beim Speichern weg). Er gilt für alles, was Liefo an dem Tag selbst ausschreibt, für den Push der Abfrage und als Vorschlag im Formular. Ohne die Spalte 503 mit Migrationshinweis.

**D-199 Alarm bei weiter nicht angesehener Schicht.** Hat der Fahrer eine bestätigte Schicht 6 Stunden nach der Erinnerung (D-194) noch nicht angesehen und beginnt sie in weniger als 24 Stunden, bekommen die Alarm-Handys einmal „Lea hat Do., 10.12. 11:00–15:00 auch nach der Erinnerung um 09:10 nicht angesehen“, zwischen 7 und 22 Uhr (`shift_wishes.unseen_alarm_at`, `/cron/shift-reminders`). Der Knopf „Neu ausschreiben“ (Alarm-Aktion `unseen`) sagt die Schicht für den Fahrer ab („Neu ausgeschrieben: nicht angesehen“, zählt in der Zuverlässigkeit als Absage), schreibt sie ohne ihn aus und schickt ihm einen Push; hat er sie inzwischen angesehen, bleibt sie und die Alarm-Seite sagt es. Ohne die Spalte kein Alarm.

**D-200 Antworten beim Einzeln-Fragen.** Liefo merkt sich je Anfrage beim Nacheinander-Fragen (D-187), ob der Gefragte übernommen, „Nein danke“ gesagt oder die 20 Minuten verstreichen lassen hat (`ask_answers`, 60 Tage). Wer in 30 Tagen mindestens dreimal gefragt wurde und in der Hälfte nicht antwortete, kommt beim Nacheinander-Fragen und in den Wellen (D-178, D-183) nach allen anderen; heute frei Gemeldete bleiben vorn (D-195). „Stunden diesen Monat“ zeigt je Fahrer „4× · 1 übernommen · 3 ohne Antwort · wird zuletzt gefragt“. „Nein danke“ zählt nicht gegen den Fahrer. Ohne die Tabelle bleibt die Reihenfolge wie D-195.

**D-201 Sondertag 2 bis 3 Tage vorher.** Die 18-Uhr-Prüfung meldet einen Sondertag, der 2 oder 3 Tage entfernt ist und dessen bestätigte Schichten und offene Wünsche den Bedarf nicht decken, einmal an die Alarm-Handys („★ Fr., 11.12.: es fehlen noch 18–19 Uhr“, `ops.specialGapAlarm`, Feld `special_gaps`), mit dem Knopf „Lücken ausschreiben“ für genau diesen Tag (Alarm-Aktion `gaps` wie in der Sonntagsvorschau, höchstens 3 Schichten, nicht doppelt). Morgen meldet wie bisher die 18-Uhr-Meldung (D-145). Kein Schalter: nur die Alarm-Handys, je Tag einmal.

**D-202 Obergrenze der Anfragen je Fahrer und Tag.** „je Fahrer höchstens 4 Anfragen am Tag“ (`plan_settings.ask_push_limit`, 1 bis 20 oder beliebig viele; nach der Migration 4, bis jemand es ändert). Anfragen sind Angebote offener Schichten (auch zweite Welle, steigender Zuschlag, Teilen, „Jetzt an alle“, Tausch-Angebote), Einspring-Bitten, die 18-Uhr-Frage und die Abfrage der Sondertage; eigene Schichten, Erinnerungen, Quittungen und Wochenplan zählen nicht. Gezählt wird je Fahrer und Berliner Tag (`ask_pushes`, 2 Tage aufbewahrt); wer an der Grenze ist, bekommt die Anfrage nicht, und beim Nacheinander-Fragen wird er übersprungen, statt 20 Minuten auf ihn zu warten. Die Konsole meldet beim Ausschreiben „2 über ihrer Tagesgrenze nicht benachrichtigt“. Ohne Spalte oder Tabelle keine Grenze.

**D-203 Kommende Sondertage in der Fahrer-App.** Die App lädt die Wünsche jetzt beim Öffnen (ein Aufruf) und zeigt oben eine Karte mit den nächsten drei Sondertagen, für die der Fahrer noch keinen Wunsch hat: Name des Feiertags, Zuschlag, wenn es einen gibt (`special_bonus` je Tag aus D-192/D-198), und „eintragen“, das den Tag in „Wann kannst du?“ wählt und es aufklappt.

**D-204 „Nochmal erinnern“.** Der Alarm aus D-199 hat jetzt zwei Knöpfe: „Nochmal erinnern“ (Alarm-Aktion `remind`, ein Push „Die Disposition fragt nach“ an den Fahrer, zählt nicht gegen D-202) und „Neu ausschreiben“. Hat der Fahrer die Schicht inzwischen angesehen, sagt die Alarm-Seite das; ohne Handy mit Benachrichtigungen ebenfalls („bitte anders erreichen oder neu ausschreiben“).

**D-205 Bilanz in der Sonntagsvorschau.** Die Sonntagsvorschau (D-174) hängt an: „Letzte 7 Tage einzeln gefragt: 12×, 7 übernommen, 2 nein, 3 ohne Antwort.“ (aus `ask_answers`, D-200), nur wenn es Anfragen gab. So sieht die Disposition, ob das Nacheinander-Fragen (D-187, D-193) trägt.

**D-206 Vorschlag für einen Sondertag.** In der Zeile eines Sondertags mit unbestätigten Wünschen steht „Vorschlag“. Er rechnet sofort wie „Vorschlag für morgen“ (D-137, mit Verdienstgrenze, Wochenstunden, Regeln, Monatsstunden und Zuverlässigkeit), nur gegen den Bedarf dieses Tags, und bestätigt die ausgewählten Schichten über `/console/shift-confirm`, auch Wochen vorher. Lücken lassen sich von dort ausschreiben. Keine neue Route.

**D-207 Ruhezeiten der Fahrer.** Unter „Jede Woche gleich“ stellt der Fahrer ein: „keine Anfragen ab 21:00 bis 8 Uhr“ (18:00 bis 23:00 in halben Stunden) und Tage ganz ohne Anfragen (höchstens sechs) (`driver_prefs.quiet_from_min`, `quiet_days`, `/driver/prefs`). In dieser Zeit bekommt er keine Anfragen (die Arten aus D-202) und wird beim Nacheinander-Fragen übersprungen; eigene Schichten, Erinnerungen und Quittungen kommen. Beim Ausschreiben meldet die Konsole „1 in ihrer Ruhezeit nicht benachrichtigt“ (`push.quiet`). Ohne Spalten 503 beim Speichern und keine Ruhezeit.

**D-208 Anfragen heute.** „Stunden diesen Monat“ hat die Spalte „Anfragen heute“: je Fahrer die heute gezählten Anfragen gegen die Grenze („4/4 voll“) und seine Ruhezeit („Ruhe ab 21:00, So“) (`ask_today`, `quiet` im Schichtplan). So sieht die Disposition vor dem Einspringen-Fragen, wen Liefo gerade nicht erreicht.

**D-209 Unbestätigte Wünsche für Sondertage.** Die 18-Uhr-Prüfung meldet einen Sondertag 4 oder 5 Tage voraus mit Wünschen, die noch nicht bestätigt sind, einmal an die Alarm-Handys, mit den Namen und dem Hinweis auf den Vorschlag (`ops.specialOpenAlarm`, Feld `special_open`). Die Zeile des Sondertags zeigt „2 Wünsche, 1 noch nicht bestätigt“.

**D-210 Rückblick auf Sondertage.** Sondertage der letzten 31 Tage mit Tagesbericht stehen unter „Rückblick“: geplante Fahrerstunden, gebrauchte (aus den Bestellungen je Stunde, gerechnet wie die Prognose) und ein Faktor für das nächste Mal auf den Bedarf des Wochentags („× 1,5“, auf Viertel gerundet, 0,5 bis 3) (`specialReview` in `plan.ts`, `special_review` im Schichtplan). Damit das geht, behält `/console/need-profile` vergangene Sondertage 31 Tage, egal was die Konsole schickt (außer der Bedarf von Hand wird ganz entfernt); für die Planung zählen sie nicht.

**D-211 Anfragen nach der Ruhezeit nachholen.** Erreicht eine ausgeschriebene Schicht (an alle, zweite Welle, „Jetzt an alle“, Rest nach dem Nacheinander-Fragen) Fahrer in ihrer Ruhezeit (D-207) nicht, merkt sie sich die Schicht (`open_shifts.quiet_skip`) mit der ersten halben Stunde zwischen 8 und 22 Uhr, in der einer von ihnen wieder erreichbar ist (`quiet_due_at`). Dann schickt `/cron/open-shifts` (von `liefo-watch` gerufen) ihnen das Angebot, sofern die Schicht noch offen ist, sie an dem Tag keine Schicht haben und die Grenze aus D-202 es zulässt; wer noch in Ruhe ist, wartet weiter. Beginnt die Schicht vorher (bis 30 Minuten davor), wird nichts nachgeholt. Nie nachts: Ein Ruhetag endet für das Nachholen erst um 8 Uhr. Ohne Spalten kein Nachholen.

**D-212 Ruhige Zeiten fürs Alarm-Handy.** Mit „Hinweise ohne Eile ans Alarm-Handy nur 9–20 Uhr“ (`plan_settings.alarm_calm`, nach der Migration an) sammelt Liefo Hinweise, die warten können, von 20 bis 9 Uhr (`ops.calmQueue`, höchstens 20, gleiche Meldung ersetzt die alte) und schickt sie ab 9 Uhr (`/cron/calm-flush`, von `liefo-watch` gerufen): die neuesten drei einzeln mit frischen Knöpfen und der Uhrzeit, ältere in einem Push „2 Hinweise aus der Nacht“ mit ihren Titeln. Warten können: Tausch (freigegeben oder wartet), Übernahme einer offenen Schicht, Freigabe-Wunsch und Rückgabe für spätere Tage, Einwand zum Stundenzettel, Wochenbericht, Sondertags-Meldungen (D-201, D-209), nicht angesehene Schicht eines späteren Tages (D-199). Sofort kommen: Ausfall der Konsole, Überlast, unbesetzt, Warnung 2 h vorher, nicht erschienen, Absage, offenes Bargeld, alles für heute.

**D-213 Vorschlag per Alarm-Knopf.** Der Alarm über unbestätigte Sondertags-Wünsche (D-209) hat den Knopf „Vorschlag bestätigen“ (Alarm-Aktion `propose`). Die Function rechnet den Vorschlag selbst (`proposeDay` in `plan.ts`: die Wünsche, die die meisten fehlenden Stunden füllen, zugeschnitten, bei Gleichstand wer im Monat die wenigsten Stunden hat), lässt Fahrer mit Hindernis aus (Verdienstgrenze eingetragen, Wochenstunden, Schichtlänge, Ruhezeit wie D-160) und rechnet ohne sie neu, bestätigt die übrigen und schickt jedem „Schicht bestätigt“. Die Alarm-Seite nennt Bestätigte, Ausgelassene mit Grund und was noch offen ist. Anders als in der Konsole (D-206) gilt eine eingetragene Verdienstgrenze als Hindernis, weil die Function den Verdienst nicht hochrechnet.

**D-214 Faktor aus dem Rückblick.** Beim Anlegen eines Sondertags ist der Faktor vorgewählt, den der neueste Rückblick (D-210) für das nächste Mal nennt, auch wenn er nicht zu den üblichen gehört („× 1,75 (Rückblick Do., 03.12.)“). Wählt die Disposition selbst, bleibt ihre Wahl. Nur Konsole.

**D-215 Anfragen heute in der Fahrer-App.** Unter „Meine Woche“ steht „Heute 3 von höchstens 4 Anfragen · Ruhe ab 21:00“, an der Grenze „für heute keine weiteren“, am Ruhetag „heute ist dein Tag ohne Anfragen“ (`asks` in den Fahrer-Wünschen: heute gezählt, Grenze, Ruhe ab, Ruhetag). Ohne die Tabelle aus D-202 fehlt die Zeile.

**D-216 Vorschlag für morgen per Alarm-Knopf.** Die 18-Uhr-Meldung „Schichtplan für morgen offen“ hat den Knopf „Vorschlag bestätigen“, sobald offene Wünsche passen. Er bestätigt den Vorschlag der Function wie D-213, mit dem Bedarf für morgen (bei Regen erhöht, D-235).

**D-217 Vorschau beim Ausschreiben.** Unter dem Formular für offene Schichten steht für den gewählten Tag, wen eine Ausschreibung jetzt erreicht: „Erreicht jetzt 2 von 5 Fahrern · 2 in Ruhezeit, hören Mi., 08:00 davon · 1 an der Tagesgrenze“ (`/console/open-shift-preview`). Gezählt werden Fahrer ohne Schicht an dem Tag, nicht abwesend.

**D-218 Was Liefo selbst getan hat.** Automatische Schritte landen 24 Stunden lang in `ops.autoLog` (höchstens 40): Absage ausgeschrieben, um 18 Uhr ausgeschrieben, Sondertag abgefragt, Tausch freigegeben, unbesetzt zurückgezogen, geteilt, Zuschlag erhöht, nach der Ruhezeit gefragt, von der Warteliste nachbesetzt. Die Konsole zeigt sie unter „Liefo hat selbst erledigt“. Warten morgens Hinweise (D-212), kommen die Schritte der Nacht als eigener Push „nachts selbst erledigt“ vorneweg. Was Fahrer oder die Disposition tun, steht nicht darin.

**D-219 „Heute keine Anfragen mehr“.** Angebote offener Schichten haben im Push den zweiten Knopf „Heute nicht mehr“ (`&rest=1`; beim Einzeln-Fragen steht dort weiter „Nein danke“), die Fahrer-App einen Knopf neben der Zeile aus D-215. Bis morgen früh (8 Uhr oder das eigene Ende der Ruhe, D-232) bekommt der Fahrer keine Anfragen (`driver_prefs.rest_until`, `/driver/rest-today`, wieder aus mit `on: false`). Er gilt solange als in Ruhezeit, also holt D-211 verpasste Angebote danach nach.

**D-220 Warteliste.** Tippt ein Fahrer auf eine schon vergebene offene Schicht, kommt er auf ihre Warteliste (`open_shifts.waitlist`, 409 `waitlisted` mit Platz). Sagt der Übernehmende ab oder gibt zurück, bekommt der erste auf der Liste, der an dem Tag frei, nicht abwesend und ohne Hindernis ist (wie D-224), die Schicht direkt mit Zuschlag und einer Nachricht; die Absage wird dann nicht neu ausgeschrieben. Die Konsole zeigt die Warteliste bei Schichten, die auf Freigabe warten. Ohne Spalte bleibt es bei „Schon vergeben“.

**D-221 Teil einer offenen Schicht.** In der Fahrer-App gibt es bei Schichten ab 2 Stunden ohne Freigabe „Nur einen Teil“: von–bis in halben Stunden, mindestens 1 Stunde. Die offene Schicht schrumpft auf den Teil, der Rest (je Stück ab 1 Stunde) wird mit gleichem Zuschlag neu ausgeschrieben, ohne den Fahrer. Kürzere Reste fallen weg; die Alarm-Meldung nennt das.

**D-222 Wartende Hinweise in der Konsole.** „1 Hinweis wartet bis 9 Uhr: …“ mit „Jetzt senden“ (`/console/calm-flush`, schickt sofort wie um 9 Uhr).

**D-223 Ruhezeit und Warteliste in der Liste.** Offene Schichten zeigen „2 hören um 08:00 davon (Ruhezeit)“ (D-211) und „Warteliste: Ida“ (D-220).

**D-224 Verdienstgrenze im Server-Vorschlag.** Statt einen Fahrer mit eingetragener Grenze immer auszulassen, rechnet die Function hoch: Verdienst des Monats aus den Tagesberichten plus bestätigte Schichten im Monat plus diese Schicht, mal seinem Stundenverdienst (sonst dem der Flotte, D-133). Darüber steht er mit „Verdienstgrenze (≈ 75,00 € von 55,00 €)“ unter „Nicht eingeteilt“. Ohne Stundenverdienst bleibt „Verdienstgrenze eingetragen“ das Hindernis. Gilt für D-213, D-216, D-225 und die Warteliste; der automatische Tausch (D-160) bleibt vorsichtig.

**D-225 Wünsche der Woche per Knopf.** Die Sonntagsvorschau hat „Wünsche bestätigen“, wenn Lücken und offene Wünsche da sind; er bestätigt den Vorschlag für jeden Tag Mo–Sa. Ein Push trägt zwei Knöpfe, Reihenfolge: Standardwoche, Wünsche bestätigen, Lücken ausschreiben.

**D-226 Rollen der Alarm-Handys.** Unter „Offline-Alarm aufs Handy“ je Handy „alle Hinweise“ oder „nur Dringendes“ (`ops_push.role`, `/console/alarm-phone-role`). Ein Handy für Dringendes bekommt nichts, was warten kann (D-212), auch nicht um 9 Uhr.

**D-227 Nachholen gebündelt.** Hat ein Fahrer in der Ruhezeit mehrere Angebote verpasst, kommen sie nach der Ruhezeit in einem Push „3 Schichten zu vergeben“ mit Tagen, Zeiten und Zuschlag; das zählt einmal gegen die Tagesgrenze (D-202).

**D-228 Rückblick-Faktor auf kommende Sondertage.** Ist ein Sondertag ab heute mit einem anderen Faktor geplant, als der neueste Rückblick (D-210) nennt (Abweichung ab 0,1), steht in seiner Zeile „auf × 1,75“. Ein Klick rechnet den Tag aus dem Wochentagsbedarf neu.

**D-229 Zeit bis zur Übernahme.** Jede Übernahme einer offenen Schicht wird mit Angebots- und Übernahmezeit und Zuschlag gespeichert (`open_takes`, 90 Tage). Schichten, die auf Freigabe warten, zeigen „nach 40 min“.

**D-230 Zuschlag aus Erfahrung.** Unter dem Formular: „Erfahrung (60 Tage): ohne Zuschlag nach 95 min (6×) · +5 € nach 40 min (3×)“, der Median je Zuschlag in ganzen Euro (`take_stats`). Liefo schlägt keinen Zuschlag vor; die Zahlen helfen beim Wählen.

**D-231 Anfragen der Woche.** Konsole und Wochenbericht nennen „Letzte 7 Tage: 34 Anfragen an 9 Fahrer · 6 offene Schichten übernommen, im Mittel nach 35 min“. Dafür bleiben gezählte Anfragen (`ask_pushes`) 31 statt 2 Tage. Der Tagesbericht bleibt unverändert, weil er in der Konsole entsteht.

**D-232 Ende der Ruhe am Morgen.** Fahrer wählen „bis 8, 9 oder 10 Uhr“ (`driver_prefs.quiet_end_min`). Ohne Ruhe am Abend heißt das: keine Anfragen vor dieser Uhrzeit. Nachgeholt wird frühestens dann.

**D-233 Wer getippt hat.** Nach einem Knopf am Alarm-Handy hören die anderen Handys „Liefo: Handy hat „Lücken ausschreiben“ getippt“ mit dem Ergebnis, als Hinweis, der warten kann. Das tippende Handy bekommt es nicht.

**D-234 Anfragen in 30 Tagen.** „Stunden diesen Monat“ hat die Spalte „Anfragen 30 T.“, mit „viel“ ab dem Doppelten des Mittelwerts (mindestens 10).

**D-235 Wetter im Bedarf.** Mit „bei Regen +10/20/30 % Fahrer“ (`plan_settings.rain_boost_pct`) fragt die Function für heute bis übermorgen die stündliche Regenvorhersage von Open-Meteo für Stuttgart-Mitte ab (ohne Konto, nur die Koordinaten der Stadt, 3 Stunden zwischengespeichert in `ops.weather`). Stunden 11–22 mit mindestens 0,5 mm bekommen mehr Fahrer (aufgerundet). Das gilt für Wochenraster, 18-Uhr-Prüfung und Server-Vorschlag; die Konsole zeigt „Regen erwartet: Mi. 17, 18 Uhr · Bedarf dort +30 %“. Ist Open-Meteo nicht erreichbar, gilt der Bedarf ohne Regen.

**D-236 „Bin dabei“.** Die Erinnerung 30 Minuten vor Beginn hat den Knopf „Bin dabei“ (`&checkin=<Tag>`, `/driver/shift-checkin`, `shift_wishes.checked_in_at`); in der App steht er am heutigen Tag bis zum Beginn, danach „✓ dabei“, in der Konsole „„Bin dabei“ 17:32“. Hat ein erinnerter Fahrer 10 Minuten vor Beginn weder getippt noch ist er online, hören die Alarm-Handys einmal davon, mit „Nochmal erinnern“ und „Um Einspringen bitten“ (`checkin_alarm_at`, liefo-watch ruft dafür `/cron/shift-reminders`). „Nicht erschienen“ (D-131) bleibt unverändert.

**D-237 Function-Aufrufe zählen.** Die Function `liefo` zählt jede Anfrage, `liefo-tick` jeden Lauf (nicht die Konsolen-Aufrufe darin), und schreibt in Paketen (je 25 oder nach einer Minute, ein neuer Tag sofort) in `fn_calls` über `liefo_count_calls()`, die die Monatssumme zurückgibt. Was ein beendeter Worker noch nicht geschrieben hat, fehlt; die Zahl ist eine Untergrenze. Ab 80 % von 500 000 im Monat (Free-Plan) hören die Alarm-Handys einmal im Monat davon (`ops.budgetAlarm`). Der Reiter „Live“ zeigt unter „Hintergrund und Kontingent“ heute, Monat und Hochrechnung (`/console/health`).

**D-238 Fehler der Hintergrundjobs.** `liefo_job_health()` (nur `service_role`) liefert fehlgeschlagene pg_cron-Läufe und Aufrufe von pg_net mit HTTP-Fehler, Fehlermeldung oder Zeitüberschreitung der letzten 24 Stunden, je höchstens 20, Meldungen auf 200 Zeichen gekürzt. Dieselbe Klappe im Reiter „Live“ listet sie oder sagt „ohne Fehler“. pg_net hält Antworten nur einige Stunden; ältere fehlen dann.

**D-239 Rückgängig im Protokoll.** Einträge in „Liefo hat selbst erledigt“ (D-218), die sich zurücknehmen lassen, haben „Rückgängig“ (`/console/auto-undo` mit der Zeit des Eintrags): offene Schichten, die Liefo selbst ausgeschrieben hat (Absage, 18 Uhr, Regen, jede Woche), werden zurückgezogen, solange niemand sie übernommen hat; ein selbst freigegebener Tausch geht vor Beginn an den ursprünglichen Fahrer zurück, beide bekommen einen Push. Geht es nicht mehr, kommt 409 mit dem Grund. Ein Eintrag lässt sich einmal zurücknehmen.

**D-240 Warteliste in der Fahrer-App.** Die Fahrer-Wünsche enthalten `waitlist` mit Platz („Warteliste: Fr., 11.12. 18:00–22:00, Platz 2“) und „austragen“ (`/driver/waitlist-leave`).

**D-241 Zuschlag aus Erfahrung, automatisch.** Mit „Zuschlag aus Erfahrung“ (`plan_settings.auto_bonus`) bekommen Schichten, die Liefo selbst ausschreibt, den kleinsten Zuschlag, der in 60 Tagen bei mindestens 3 Übernahmen im Median innerhalb eines Drittels der Zeit bis Beginn (mindestens 30 Minuten) genommen wurde; reicht keiner, den schnellsten. Nie unter dem Sondertag-Zuschlag (D-192), höchstens 20 €. Ohne Erfahrung bleibt es beim Sondertag-Zuschlag.

**D-242 Regen-Alarm am Tag selbst.** Mit Regen-Einstellung (D-235) ruft liefo-watch um 10:30 und 14:30 `/cron/rain-check` (je einmal, `ops.rainCheck`). Fehlen in Stunden ab einer Stunde von jetzt, in denen Regen erwartet ist, Fahrer gegenüber dem erhöhten Bedarf (bestätigte und offene Schichten zählen), hören die Alarm-Handys einmal am Tag davon (`ops.rainAlarm`), mit „Lücken ausschreiben“ (Alarm-Knopf `rain`, je Tippen die zusammenhängenden Stunden, höchstens drei) und „Um Einspringen bitten“.

**D-243 Regen im 18-Uhr-Push.** Ist für morgen Regen erwartet und die Regen-Einstellung an, heißt der Push an Fahrer ohne Eintrag „Morgen Regen – es fehlen Fahrer“ mit „Regen ab 18 Uhr erwartet.“

**D-244 Jede Woche ausschreiben.** Unter „Schicht ausschreiben“ legt die Disposition bis zu 7 Schichten an („Sa 18:00–22:00“, `plan_settings.repeat_open`). Um 18 Uhr schreibt Liefo sie für übermorgen aus (nacheinander fragen und Zuschlag wie eingestellt), nicht wenn dort schon eine offene Schicht liegt oder bestätigte Schichten jede ihrer Stunden mit so vielen Fahrern decken, wie der Bedarf verlangt, mindestens einem.

**D-245 Lohn-CSV je Tag.** Neben dem Stundenzettel (D-138) gibt es „Lohn-CSV je Tag“: eine Zeile je Fahrer und Tag mit geplant von–bis, gefahren, Pause, Arbeitszeit, Verdienst, Trinkgeld, Zuschlag und Pausenregel, nur im Browser aus den Tagesberichten.

**D-246 Pausenregel der Disposition.** Unter „Schichtlänge, Ruhezeit und Pause“ wählt die Disposition z. B. „ab 6 h Schicht 30 min“ (`plan_settings.break_after_min`, `break_min`, nur beide zusammen). Die Erinnerung ab dieser Schichtlänge sagt „Bitte 30 Minuten Pause einplanen“, die Lohn-CSV vermerkt je Tag „erfüllt“, „zu kurz (20 von 30 min)“ oder „unbekannt“. Wie bei D-150 sind es eigene Vorgaben, keine gesetzlichen Werte.

**D-247 Fahrer-App auf Englisch.** Oben rechts schaltet „EN“/„DE“ die Hauptbedienung um (Anmelden, Schicht starten/beenden, Abschnitte, Knöpfe der Schichten), gespeichert im Handy. Texte vom Server (Pushes, Fehlermeldungen, Hinweise) bleiben deutsch.

**D-248 Zeitfenster je Alarm-Handy.** Je Handy „rund um die Uhr“ oder z. B. „10–23 Uhr“ (`ops_push.active_from`, `active_to`, auch über Mitternacht, `/console/alarm-phone-hours`). Alarme gehen nur an Handys in ihrem Fenster; ist keins wach, an alle, damit nichts verloren geht.

**D-249 Geplant gegen Bedarf, 4 Wochen.** Ein Raster je Wochentag und Stunde 11–22: Fahrer im Schnitt geplant gegen gebraucht aus den Tagesberichten der letzten 28 Tage (`cover` in `/console/wishes`); rot, wo mindestens ein halber Fahrer fehlte, grün ab einem darüber.

**D-250 Meine Anfragen.** Die Fahrer-App zeigt „30 Tage: 12 Anfragen, 3 übernommen“ (`month_asks`, aus `ask_pushes` und `open_takes.driver_id`).

**D-251 Teil auch mit Freigabe.** „Nur einen Teil“ gibt es jetzt auch bei Schichten mit Freigabe: der Teil wartet auf Freigabe, der Rest wird mit Freigabe neu ausgeschrieben.

**D-252 Nur an zuverlässige Fahrer.** „nur zuverlässige“ beim Ausschreiben (`open_shifts.reliable_only`) lässt Fahrer aus, die in 30 Tagen bei mindestens 3 Schichten mehr als jede fünfte verpasst oder abgesagt haben (aus den Tagesberichten wie D-163); neue Fahrer zählen als zuverlässig. Sie bekommen keinen Push, sehen die Schicht nicht und können sie nicht übernehmen (409 `reliable_only`). Teile und Hälften erben die Einstellung.

**D-253 Vorschau mit Namen.** Die Vorschau (D-217) nennt die Fahrer in Ruhezeit und an der Tagesgrenze mit Vornamen.

**D-254 Heute im Dienst auf dem Tablet.** `GET /api/v1/today` liefert `drivers_today` (Vorname, bestätigt von–bis), das Tablet zeigt „Heute im Dienst: Lea 11:00–15:00 · Can 18:00–22:00“. Keine weiteren Fahrerdaten.

**D-255 Regen in der Erinnerung.** Ist die Regen-Einstellung an und fällt Regen in die Schicht, sagt die Erinnerung 30 Minuten vorher „Regen erwartet ab 13 Uhr – Regenjacke mitnehmen.“

**D-256 „Bin dabei“-Quote in der Reihenfolge.** Die Erinnerung 30 Minuten vorher und „Bin dabei“ werden je Fahrer und Tag festgehalten (`shift_checkins`, 60 Tage). Wer ab 3 Erinnerungen in 30 Tagen bei weniger als der Hälfte zusagt, kommt beim Ausschreiben in die späte Gruppe, wie bei D-200. Die Monatsstunden zeigen „Bin dabei 30 T.“ als „2/5 · später gefragt“.

**D-257 Aufrufe je Route.** Die Function zählt ihre Aufrufe zusätzlich nach Art: Konsole, Fahrer-App (auch Kalender und Plan-Link), Tablet/API, Cron-Jobs, Server-Konsole (`liefo-tick`), Sonstiges (`fn_calls.routes`). „Hintergrund und Kontingent“ zeigt die Anteile für den Monat und heute.

**D-258 Fehlerserien melden.** Scheitert ein `pg_cron`-Job dreimal hintereinander (`liefo_job_streaks()`), ruft `liefo-watch` `/cron/job-alarm`; die Alarm-Handys hören einmal je Serie davon (`ops.jobAlarm` merkt sich den letzten Lauf). `liefo_retention` hält `cron.job_run_details` 7 Tage.

**D-259 „Komme später“.** Neben „Bin dabei“ wählt der Fahrer 10, 15, 20 oder 30 Minuten (`/driver/shift-late`, bis 30 min nach Beginn, einmal); die Erinnerung hat dafür den Knopf „Komme 15 min später“. Das zählt als Zusage, die Alarm-Handys hören „Fahrer kommt später“, und „nicht erschienen“ wartet die gemeldete Zeit ab (`shift_wishes.late_min`).

**D-260 Platz 1 auf der Warteliste.** Rückt jemand auf Platz 1 einer Warteliste (D-220) vor, weil der Vordere übernommen oder sich ausgetragen hat, bekommt er einen Push „Du bist jetzt Erster auf der Warteliste“.

**D-261 Zuschlag und Teilung zurücknehmen.** Im Protokoll „Liefo hat selbst erledigt“ lassen sich auch „Zuschlag erhöht“ (setzt Zuschlag und Höchstwert zurück) und „lange Schicht geteilt“ zurücknehmen. Bei der Teilung werden die beiden Hälften geschlossen und die Schicht als neue Zeile wieder ganz ausgeschrieben, die nie erneut geteilt wird; das geht nur, solange keine Hälfte übernommen oder zurückgezogen ist.

**D-262 Rote Zelle ausschreiben.** Ein Klick auf eine rote Zelle im Raster „Geplant gegen Bedarf“ (D-249) stellt das Formular „Schicht ausschreiben“ auf den nächsten solchen Wochentag, ab dieser Stunde über die folgenden roten Stunden, mindestens 2 h, höchstens bis 23 Uhr. Ausgeschrieben wird erst mit „Ausschreiben“.

**D-263 Zuschlag für Regen-Lücken.** „Regen-Lücken“ (`plan_settings.rain_bonus_cents`, ganze Euro bis 20 €) gilt für die Lücken, die bei Regen ausgeschrieben werden (D-242); ist der Zuschlag aus Erfahrung (D-241) höher, gilt der.

**D-264 Pushes auf Englisch.** Schaltet ein Fahrer die App auf EN (D-247), merkt sich der Server das (`/driver/lang`, Tabelle `driver_lang`). Erinnerung, Ausschreibung, 18-Uhr-Frage und Warteliste kommen dann auf Englisch, mit englischen Knöpfen und Datum („Thu 10 Dec“, „€3.00“). Fehlermeldungen bleiben deutsch.

**D-265 Jede Woche mit Ende und Ausnahmen.** Eine wiederkehrende Ausschreibung (D-244) kann ein Enddatum und ausgelassene Tage haben (`repeat_open[].until`, `skip`); vergangene ausgelassene Tage fallen beim Speichern weg.

**D-266 Schwelle für „zuverlässig“.** Die Disposition wählt 10, 20 oder 30 % (`plan_settings.reliable_share_pct`, Vorgabe 20 % wie bisher), ab 3 Schichten in 30 Tagen.

**D-267 Kontingent im Wochenbericht.** Der Wochenbericht (D-108) endet mit „Function-Aufrufe 7 Tage: X; Monat hochgerechnet Y von 500.000 (Z %).“

**D-268 Pausenhinweis am Schichtende.** Mit Pausenregel (D-246) zeigt die Fahrer-App nach „Schicht beenden“, wenn die Schicht lang genug war und die Pause kürzer: „Heute 10 min Pause. Die Disposition sieht ab 6 h Schicht 30 min vor; bitte beim nächsten Mal einplanen.“ Nur ein Hinweis, nichts wird gespeichert.

**D-269 Wochentage je Alarm-Handy.** Neben dem Zeitfenster (D-248) jeden Tag, Mo–Fr, Sa–So, Fr–So oder Mo–Sa (`ops_push.active_days`, `/console/alarm-phone-days`). Ein Fenster über Mitternacht gehört zu seinem Starttag. Ist an einem Tag kein Handy wach, bekommen alle den Alarm.

**D-270 Meine Anfragen.** Unter „Meine Anfragen“ sieht der Fahrer seine letzten 10 Anfragen aus 30 Tagen mit Tag, Uhrzeit und Ergebnis (übernommen, abgelehnt, keine Antwort), aus `ask_answers` und den Übernahmen.

**D-271 Fahrerstatus auf dem Tablet.** „Heute im Dienst“ (D-254) sagt je Fahrer „unterwegs“, „frei“ oder „nicht im Dienst“. Weiter keine Position und keine Aufträge.

**D-272 Teil nach Wochenstunden.** „Nur einen Teil“ (D-221) schlägt so viel vor, wie die Wochenhöchststunden des Fahrers in dieser Woche noch erlauben, in halben Stunden, mindestens 1 h; ohne Grenze oder in einer anderen Woche wie bisher 2 h.

**D-273 Regen im Aushang.** Lese-Link und Aushang (D-158, D-165) zeigen im Tageskopf die Regenstunden aus der Vorhersage (heute bis übermorgen), z. B. „🌧 12–15, 19“.

**D-274 Lohn-CSV nach Wahl.** Spalten und Trennzeichen der Lohn-CSV (D-245) sind wählbar: Semikolon mit Dezimalkomma, Komma mit Dezimalpunkt oder Tabulator; gespeichert im Browser.

**D-275 Bin dabei per Standort.** Ist „Echtes GPS“ an und das Handy höchstens 8 km von der Mitte des Liefergebiets, meldet die App in den 15 Minuten vor einer bestätigten Schicht von selbst „Bin dabei“ (`via: 'gps'`, `shift_wishes.checkin_via`). Ein Fahrer, der schon online ist, zählt für den Alarm ohne Zusage (D-236) als dabei. Die Konsole zeigt, wie die Zusage kam: Knopf, Standort, online oder „kommt später“.

**D-276 Schichtbeginn.** Im Schichtplan steht für heutige Schichten ab 30 Minuten vor bis 15 Minuten nach Beginn (nach gemeldetem „Komme später“) eine Leiste: „18:00 Lea: dabei (Standort)“, „kommt 15 min später“, „noch keine Rückmeldung, Beginn in 5 min“ oder „fehlt noch“. Fehlt jemand oder ist 10 Minuten vorher noch keine Rückmeldung da, gibt es „Um Einspringen bitten“ (D-117). Solange die Leiste steht, lädt der Plan alle 2 Minuten neu.

**D-277 Pausen-Erinnerung.** Mit Pausenregel (D-246) bekommt ein Fahrer im Dienst einen Push „Zeit für deine Pause“, wenn er 2 Stunden vor der Schichtlänge der Regel (frühestens 2 Stunden nach Beginn, nicht in den letzten 30 Minuten) noch nicht genug Pause hat und gerade keine macht; einmal je Schicht (`shift_wishes.break_reminded_at`). `liefo-watch` ruft dafür `/cron/shift-reminders`.

**D-278 Feierabend-Erinnerung.** Ist ein Fahrer 15 Minuten nach dem Ende seiner bestätigten Schicht noch im Dienst und ohne Tour, kommt einmal „Schicht noch offen“ mit dem Knopf „Schicht beenden“ (`&end=1` beendet die Schicht beim Öffnen der App; `shift_wishes.end_reminded_at`).

**D-279 Anfang ausschreiben bei Verspätung.** Mit dem Schalter „„Komme später“ ab 20 min: Anfang ausschreiben“ (`plan_settings.late_open`) schreibt Liefo bei 20 oder 30 Minuten Verspätung die Zeit vom Beginn (oder jetzt, auf 5 Minuten gerundet) bis zur gemeldeten Ankunft aus, an alle außer ihm, ab 15 Minuten Länge. Im Protokoll „Liefo hat selbst erledigt“, zurücknehmbar; die Alarm-Handys hören es mit.

**D-280 Sparmodus.** Hochgerechnet über 90 % der 500 000 Function-Aufrufe im Monat (aus der Zählung D-237, je Worker) meldet die Function `saver` an Konsole und Fahrer-App: Die Konsole fragt alle 12 statt 5 s (mit Realtime 25 statt 20 s, unter dem 30-s-Herzschlag) und speichert die Simulation alle 3 statt 1 Minute, die Fahrer-App fragt alle 15 s, Kalender-Abos holen alle 4 statt 1 Stunde. „Hintergrund und Kontingent“ zeigt ihn.

**D-281 Fehlerserien, auch HTTP.** Eine Serie von Fehlschlägen eines `pg_cron`-Jobs (D-258) trägt jetzt die Nummer ihres ersten Fehlschlags nach dem letzten Erfolg; so meldet `/cron/job-alarm` sie einmal, wie lange sie auch dauert (vorher hätte jeder weitere Fehlschlag erneut gemeldet). Neu als Job „pg_net“: die letzten drei Antworten auf Aufrufe von `liefo-watch` und den anderen Jobs fehlgeschlagen (keine Antwort, Zeitüberschreitung, 5xx).

**D-282 Türkisch und Arabisch.** Die Fahrer-App wählt DE, EN, TR oder AR (Auswahl statt Knopf); Arabisch von rechts nach links. Übersetzt sind wie bei D-247 Hauptbedienung und Überschriften, dazu die Rückmeldungen nach Push-Knöpfen und die neuen Hinweise. Die Pushes über eigene Schichten und Anfragen (Ausschreibung, Erinnerung, 18-Uhr-Frage, Warteliste, Pause, Feierabend) kommen in der gewählten Sprache (`driver_lang` mit `tr`, `ar`; Texte in `i18n.ts`); Nachrichten an die Disposition bleiben deutsch.

**D-283 Ablehnungen übersetzt.** Feste Ablehnungen des Servers („Schon vergeben – jemand war schneller.“, „Die Schicht hat schon begonnen.“ u. a.) und der Engine (Code falsch, Pause, Tour) zeigt die Fahrer-App in ihrer Sprache; Meldungen mit eingesetzten Werten bleiben deutsch.

**D-284 Jede Woche ohne Feiertage.** Eine wiederkehrende Ausschreibung (D-244) kann Feiertage in Baden-Württemberg auslassen (`repeat_open[].skip_holidays`, im Formular vorbelegt); Heiligabend und Silvester zählen nicht als Feiertag. Die Function rechnet sie selbst wie die Konsole (D-186).

**D-285 Alle roten Zellen.** Unter „Geplant gegen Bedarf“ (D-249) schreibt „Alle roten Zellen ausschreiben (n)“ nach einer Liste jede rote Strecke wie D-262 aus, ohne Zuschlag und Freigabe; Zeiten mit einer offenen Schicht fehlen in der Liste.

**D-286 Fährt gern bei Regen.** Unter „Jede Woche gleich“ markiert sich ein Fahrer („Ich fahre gern bei Regen“, `driver_prefs.rain_ok`). Regen-Lücken (D-242) gehen zuerst an diese Fahrer, die anderen 10 Minuten später, wenn die Schicht mehr als 45 Minuten entfernt ist; beim Nacheinander-Fragen stehen sie vorn.

**D-287 Fahrerkarte.** In „Stunden diesen Monat“ öffnet ein Klick auf den Namen eine Karte: Monat gefahren und geplant, „Bin dabei“ 30 Tage mit gemeldeten Verspätungen (`shift_checkins.late_min`), Anfragen, Antworten beim Einzeln-Fragen, Schichten mit zu spät, verpasst, abgesagt.

**D-288 Eigene Quote.** Die Fahrer-App zeigt „30 Tage: „Bin dabei“ 1 von 4 · 1× später · verpasst oder abgesagt: 1 von 3 Schichten“ und, wenn er deshalb später gefragt wird, warum (`my_stats`).

**D-289 Quote im Wochenbericht.** Der Wochenbericht nennt „Bin dabei 7 Tage: Can 1/1 (1× später), Lea 4/5“, höchstens 12 Fahrer.

**D-290 Mindeststunden zuerst.** Wer in der Woche einer offenen Schicht unter seinen Mindeststunden (D-184) liegt, wird beim Nacheinander-Fragen und in der ersten Welle vor den anderen gefragt (nach den heute frei Gemeldeten); die Fahrer-App sagt ihm „Dir fehlen diese Woche noch 5 h …“.

**D-291 Lohn-CSV als Monatssumme.** Neben „eine Zeile je Fahrer und Tag“ gibt es „Monatssumme je Fahrer“: Tage, Stunden, Pause, Arbeitszeit, Verdienst, Trinkgeld, Zuschlag und die Tage mit zu kurzer Pause, mit denselben Spalten- und Trennzeichen-Einstellungen (D-274).

**D-292 QR-Code auf dem Aushang.** Gibt es in diesem Browser einen Wochenplan-Link (D-165), trägt der gedruckte Aushang dessen QR-Code („Immer aktuell auf dem Handy“).

**D-293 Regen in meinen Schichten.** Mit der Regen-Einstellung zeigt die Fahrer-App an bestätigten Schichten von heute bis übermorgen „🌧 Regen ab 19 Uhr“ (`my_rain`, aus derselben gespeicherten Vorhersage).

**D-294 Alarm-Handy im Urlaub.** Je Alarm-Handy „stumm bis“ heute, morgen, in 2 Tagen, einer oder zwei Wochen (`ops_push.mute_until`, `/console/alarm-phone-mute`, höchstens 30 Tage). Die anderen Handys bekommen die Alarme; sind alle stumm, alle.

**D-295 Fahrer fehlt heute.** Das Tablet fragt `GET /api/v1/today` alle 10 Minuten und zeigt „Heute ein Fahrer weniger: Ida ab 18:00 abgesagt“, wenn heute eine bestätigte Schicht abgesagt wurde oder ein Fahrer nicht erschienen und noch nicht da ist (`drivers_missing`, nur Vornamen); 6 Aufrufe je Stunde und Tablet.

**D-296 Krank melden.** Die Fahrer-App hat „🤒 Krank melden“ für heute oder heute und morgen (`/driver/sick`): eine Abwesenheit für die Tage, offene Wünsche darin weg, bestätigte Schichten mit dem Grund „Krank gemeldet“ abgesagt und sofort ausgeschrieben (von der Warteliste nachbesetzt, heute ab der nächsten halben Stunde, mindestens 1 h; im Protokoll mit Rücknahme). Eine laufende Schicht bleibt, der Fahrer beendet sie selbst. Die Alarm-Handys hören „Krankmeldung“. Gespeichert wird nur die Tatsache, kein Grund. Im Tagesbericht steht die Schicht als `sick`; sie zählt weder als Schicht noch als Absage für die Zuverlässigkeit (D-163, D-252), sondern eigens („1× krank“). Der Schichtplan zeigt die kranken Schichten des Monats je Fahrer (`sick_month`, Fahrerkarte und „Stunden diesen Monat“). Keine Migration nötig.

**D-297 Nichterscheinen: Rest ausschreiben.** Mit dem Schalter (`plan_settings.noshow_open`) schreibt `/cron/no-show` den Rest jeder Schicht eines nicht erschienenen Fahrers ab der nächsten halben Stunde aus (mindestens 1 h, ohne ihn, im Protokoll mit Rücknahme); der Alarm sagt „Rest ausgeschrieben: 18:30–22:00“ statt des Knopfs (D-173).

**D-298 Arbeitszeitgesetz.** Liefo hält von sich aus höchstens 10 h am Tag (§ 3 ArbZG) und 11 h Ruhe zwischen zwei Schichten (§ 5 ArbZG) ein, unabhängig von den eigenen Grenzen der Disposition (D-150): beim Tausch ohne Freigabe und beim Server-Vorschlag (über `swapBlockers`), beim Übernehmen einer offenen Schicht (409 `law`) und bei „30 min länger“ (D-304). Beim Bestätigen in der Konsole kommt 409 `law` mit „Trotzdem bestätigen“ (`force`), ebenso beim Einteilen ohne Wunsch. Die Ausnahmen des § 5 Abs. 2 (Gaststätten u. a.) sind nicht abgebildet; Liefo ersetzt keine Rechtsberatung.

**D-299 Ohne Migration aus.** Die Checkliste nennt unter „Bis zum Datenbank-Update aus“ jede Funktion, deren Spalte fehlt (`FEATURE_COLUMNS`, 20 Einträge, z. B. „D-303 „Mehr Stunden gewünscht““), und wie oft die Function seit ihrem Start deshalb mit 503 geantwortet hat (`misses`, je Worker im Speicher).

**D-300 Abgelaufene Push-Abos.** Antwortet der Push-Dienst mit 404 oder 410, löscht die Function das Abo wie bisher und merkt sich, wenn es das letzte Handy des Fahrers war (`ops.pushGone`). Die Fahrer-App zeigt dann „Dein Handy bekommt keine Benachrichtigungen mehr. Bitte neu aktivieren.“ mit Knopf; „Push an Fahrer“ zeigt „✗ abgelaufen seit …“, die Checkliste die Zahl. Ein neues Abo (`/driver/subscribe`) löscht den Eintrag.

**D-301 Offline auch für die eigene Schicht.** „Bin dabei“, „Komme später“, „Gesehen“, die Rückmeldung und „Gelesen“ warten ohne Netz in der Fahrer-App (`liefo-plan-outbox`, höchstens 10, je Weg und Tag der neueste) und gehen mit dem Puffer der Fahraktionen (D-66) nach; die Zeile „Offline: n wartet auf Netz …“ zählt beide.

**D-302 Nachricht an alle Fahrer.** Im Schichtplan „Nachricht an alle Fahrer“ (3–500 Zeichen, `/console/notice`): ein Push an alle Fahrer-Handys (Titel in ihrer Sprache, Text wie geschrieben) und eine Karte in der Fahrer-App bis „Gelesen“ (`/driver/notice-read`), 7 Tage lang. Die Konsole zeigt, wer gelesen hat; eine neue Nachricht ersetzt die alte, „Zurücknehmen“ löscht sie. Gespeichert in `engine_state` `ops.notice`, keine Migration.

**D-303 Mehr Stunden gewünscht.** Unter „Jede Woche gleich“ wählt ein Fahrer „Mehr Stunden gewünscht: diese Woche / bis nächste Woche“ (`driver_prefs.more_until`, der Sonntag). Beim Nacheinander-Fragen und in der ersten Welle kommt er gleich nach den heute frei Gemeldeten (vor Regenfahrern und Mindeststunden). Der Schichtplan zeigt „+ Std.“.

**D-304 30 min länger.** Der Feierabend-Push (D-278) trägt „30 min länger“, wenn gerade Fahrer gebraucht werden: die Konsole meldete in den letzten 5 Minuten „viel los“ oder Überlast, oder eine offene Schicht von heute beginnt binnen einer Stunde. Der Knopf öffnet `&longer=30` (`/driver/shift-longer`, 30 oder 60 min, in der letzten Stunde der Schicht und danach): das Ende wird ab jetzt (auf 15 min gerundet) verlängert, höchstens bis 24:00 und im Rahmen von D-298; der Feierabend-Push kommt danach wieder; die Alarm-Handys hören es ohne Eile.

**D-305 Fahrer wartet an der Theke.** Die Live-Ansicht des Tablets bekommt je Bestellung `driver.waiting_since` (Abholstopp angekommen, noch nicht abgeholt). Ab 2 Minuten steht oben „Fahrer Lea wartet seit 4 min an der Theke auf LIEFO-1.“, an der Karte „wartet seit … min“. Die Ø Wartezeit an der Theke je Restaurant stand schon im Tagesbericht und unter „Gestern“ (`avgCounterWaitMin`).

**D-306 Nacht, Sonntag, Feiertag in der Lohn-CSV.** Neue Spalten „Std. ab 20 Uhr“, „Std. Sonntag“, „Std. Feiertag“ (Feiertage in Baden-Württemberg), je Tag und in der Monatssumme: vom ersten Start (sonst dem geplanten) für die gefahrenen Stunden inklusive Pause, bis höchstens 24:00. Eine Grundlage für die Lohnabrechnung, die über Sätze und Steuerfreiheit entscheidet.

**D-307 Prognose des Kontingents.** `/console/health` gibt `forecast` mit dem Tag, an dem im bisherigen Tempo 90 % und 100 % der freien Aufrufe erreicht sind (null, wenn nicht in diesem Monat); die Konsole zeigt „In diesem Tempo: 90 % am 23.12.2026 …“, der Wochenbericht den 90-%-Tag.

**D-308 „Heute“ am Alarm-Handy.** Die Alarm-Seite zeigt die bestätigten Schichten von heute mit Zustand (unterwegs, frei, Pause, dabei, kommt n min später, nicht gemeldet, fehlt, abgesagt, krank, fertig) und die offenen Schichten (`/alarm/today`). Das Handy weist sich mit seinem Push-Endpoint aus, den nur es und der Push-Dienst kennen; nur Vornamen und Zeiten.

**D-309 Bargeld im Feierabend-Push.** Hat der Fahrer noch Bargeld abzugeben (kassiert minus abgegeben, D-123), sagt der Feierabend-Push „Bitte 84,50 € Bargeld abgeben.“, auch auf Englisch, Türkisch und Arabisch.

**D-310 Wie war die Schicht?** Nach „Schicht beenden“ fragt die Fahrer-App 👍/👎 und bei 👎 nach dem Grund (lange gewartet, Restaurant langsam, lange Wege, Wetter, Sonstiges; `/driver/shift-feedback`, Tabelle `shift_feedback`, einmal je Fahrer und Tag, 90 Tage). Der Schichtplan zeigt „Rückmeldungen 7 Tage: 5× 👍, 2× 👎 (Warten 2)“, der Wochenbericht dasselbe.

**D-311 Wochenplan-Link in Fahrersprache.** `#/week?t=…&lang=tr` und eine Auswahl auf der Seite zeigen den Wochenplan auf Deutsch, Englisch, Türkisch oder Arabisch (Tage im Format der Sprache, Uhrzeiten auch im Arabischen von links nach rechts); die Wahl teilt sich das Handy mit der Fahrer-App.

**D-312 Stand der Function.** `/health` nennt den Commit, von dem die Function geladen wurde (aus `import.meta.url`), die Seite kennt ihren eigenen (`GITHUB_SHA` beim Bauen). „Hintergrund und Kontingent“ sagt „Function und Seite auf demselben Stand“ oder „Function veraltet, neu deployen“.

**D-313 Krankheit in der Lohn-CSV.** Spalte „Krank (Std. laut Plan)“: die geplanten Stunden der krank abgesagten Schichten (D-296), je Tag und in der Monatssumme.

**D-314 Sparmodus von Hand.** Unter „Hintergrund und Kontingent“ steht der Sparmodus (D-280) auf automatisch, an oder aus (`/console/saver`, `ops.saverMode`); jede Function-Instanz liest die Wahl höchstens einmal pro Minute.

**D-315 Große Knöpfe.** „A+“ im Kopf der Fahrer-App vergrößert Knöpfe und Schrift (mit Handschuhen bedienbar); die Wahl bleibt auf dem Handy.

**D-316 Function-Deploy aus CI.** Nach grünen Tests deployt der Workflow „Test & Deploy“ im Job `functions` beide Edge Functions auf denselben Commit wie die Seite: je eine einzeilige `index.ts`, die `supabase/functions/liefo/index.ts` bzw. `tick.ts` von `raw.githubusercontent.com/<repo>/<sha>/` lädt, per `supabase functions deploy --use-api --no-verify-jwt`; danach prüft er, ob `/health` den Commit meldet. Dafür braucht es das GitHub-Secret `SUPABASE_ACCESS_TOKEN` (persönlicher Access Token des Supabase-Kontos, von Hand angelegt); ohne Secret wird der Job mit einem Hinweis übersprungen. Kein Schlüssel im Repo.

**D-317 Abgelaufene Alarm-Handys.** Antwortet der Push-Dienst einem Alarm-Handy mit 404 oder 410, löscht die Function das Abo wie bisher und merkt sich Name und Zeitpunkt (`ops.alarmGone`). Die Checkliste zeigt dann „„Küche“ bekommt keine Alarme mehr … neu koppeln, gleicher Name“ statt ✓; `/console/setup` liefert `alarm_gone`. Neu koppeln unter demselben Namen löscht den Eintrag.

**D-318 Ruhezeit 10 h für Gaststätten.** Unter „Schichtlänge, Ruhezeit und Pause“ schaltet „Gaststätten-Ausnahme“ die gesetzliche Ruhe von 11 auf 10 Stunden (`plan_settings.law_rest_min`, nur 660 oder 600; § 5 Abs. 2 ArbZG, Ausgleich innerhalb eines Monats bleibt Sache des Betriebs). Gilt beim Bestätigen, beim Übernehmen offener Schichten, beim Tausch, bei „30 min länger“ und „Früher anfangen“.

**D-319 Krank bis zu 7 Tage, wieder gesund.** „Krank melden“ bietet neben heute und heute + morgen „voraussichtlich bis …“ (3–7 Tage, `/driver/sick` mit `days` 1–7); die Alarm-Handys hören „krank voraussichtlich bis Sa., 12.12.“. Ist heute eine Abwesenheit eingetragen (`away_today`), zeigt die App „Wieder gesund“ (`/driver/well`): die Abwesenheit endet gestern, schon ausgeschriebene Schichten bleiben ausgeschrieben; die Alarm-Handys hören es ohne Eile.

**D-320 Kurzfristig krank.** Beginnt eine krank abgesagte Schicht in weniger als 3 Stunden, bekommt die Ausschreibung den Zuschlag aus Erfahrung (D-241) auch ohne den Schalter, mindestens den des Sondertags; reicht die Zeit (ab 2 h), wird nacheinander gefragt, sonst alle auf einmal. Der Krank-Alarm trägt dann „Zuschlag +5 €“.

**D-321 Nachricht an einen Fahrer.** In der Fahrerkarte („Stunden diesen Monat“, Name antippen) „Nachricht nur an …“ (`/console/driver-message`, 2–500 Zeichen): Push in seiner Sprache, Karte oben in seiner App bis „Gelesen“ (`/driver/message-read`), 7 Tage; die Konsole zeigt „noch nicht gelesen“ oder „gelesen ✓“, in der Tabelle „✉“ solange ungelesen. `ops.directMessages`, eine je Fahrer.

**D-322 Nachricht an Gruppen, Vorlagen.** Die Nachricht der Disposition (D-302) geht wahlweise an alle, an heute oder morgen Eingeteilte oder an die Fahrer einer Sprache (`to`; Sprache aus `driver_lang`, Deutsch ohne Eintrag). Nur diese sehen die Karte; die Konsole zeigt „an heute Eingeteilte (2)“. Texte lassen sich als Vorlage speichern (im Browser, höchstens 12).

**D-323 Nachrichten oben festgehalten.** Die Nachricht an alle, die an ihn allein, „Früher anfangen“ und „Benachrichtigungen neu aktivieren“ stehen in der Fahrer-App direkt unter dem Kopf über Karte und Tour (beim Scrollen oben gehalten), bis sie gelesen oder erledigt sind.

**D-324 „Gleich fertig“ vom Tablet.** An jeder Bestellung mit Fahrer, solange sie nicht übergeben ist, sagt das Tablet „Gleich fertig: 2 / 5 / 10 min“ (`POST /api/v1/orders/{id}/soon`, ohne Umweg über die Konsole, höchstens einmal je Minute und Bestellung). Der Fahrer bekommt einen Push in seiner Sprache, und am Abholstopp seiner App steht „🍳 Burgerwerk: in ca. 2 min fertig“ (30 Minuten lang, `ops.soon`).

**D-325 Lange an der Theke.** Die Konsole zeigt im Reiter „Live“ „Lange an der Theke: Lea bei Burgerwerk seit 12 min“, sobald ein Fahrer seit 10 Minuten an einem Abholstopp steht; aus dem Zustand der Konsole, kein Aufruf.

**D-326 Früher anfangen.** Bis 90 Minuten vor einer bestätigten Schicht von heute bietet die App „Heute früher anfangen statt 18:00? ab 17:30 / ab 17:00“, wenn gerade Fahrer gebraucht werden (wie D-304). Ab 10:00, frühestens 15 Minuten ab jetzt, im Rahmen von D-298/D-318 (`/driver/shift-earlier`); die Alarm-Handys hören es ohne Eile.

**D-327 48 Stunden und Sonntage.** Wer diese oder nächste Woche über 48 Stunden kommt, ist in „Stunden diesen Monat“ mit „>48 h“ markiert (`week_over`), die Fahrerkarte nennt die Woche. „Sonntage und lange Wochen“ (`/console/driver-year`) zählt die gearbeiteten und geplanten Sonntage des Jahres gegen die 15 freien (§ 11 Abs. 1 ArbZG) und die Wochen über 48 h.

**D-328 DSGVO-Auskunft und Löschen.** In der Fahrerkarte unter „Daten des Fahrers (DSGVO)“: „Auskunft exportieren“ (`/console/driver-export`, JSON mit seinen Zeilen aller Fahrer-Tabellen und seinen Zeilen in den Tagesberichten; ohne Push-Schlüssel, Token, Kalender-Link und Fotos) und „Daten löschen“ mit dem Vornamen als Bestätigung (`/console/driver-forget`). Gelöscht werden Wünsche, Einstellungen, Abwesenheiten, Anfragen, Rückmeldungen, Geräte, Anmeldungen und Kalender-Link; Stundenzettel-Bestätigungen und Bargeld-Belege bleiben (Aufbewahrungspflicht), ebenso die Tagesberichte. Nicht mit kommenden Schichten oder offenem Bargeld. Den Fahrer selbst entfernt die Disposition in der Konsole.

**D-329 Lohnarten in der Lohn-CSV.** Unter „Spalten“ → „Lohnarten“ lässt sich je Betrags- oder Stundenspalte eine Lohnart-Nummer eintragen (bis 10 Buchstaben/Ziffern, im Browser gespeichert); sie steht dann statt des Titels über der Spalte, je Tag und in der Monatssumme.

**D-330 Welches Restaurant war langsam.** Bei „Restaurant langsam“ fragt die App „Welches Restaurant?“ mit den heutigen Abholungen (auf dem Handy gemerkt) oder „egal“ (`restaurant_id`, Spalte `shift_feedback.restaurant_id`). Der Schichtplan zeigt „Restaurant langsam (30 Tage): Burgerwerk 3×, …“.

**D-331 Dreimal nicht gut.** Gibt ein Fahrer dreimal in Folge 👎, hören die Alarm-Handys einmal ohne Eile „Lea fand die letzten 3 Schichten nicht gut (zuletzt: Wetter). Vielleicht kurz sprechen.“; die Tabelle zeigt „3× 👎“, die Karte den Hinweis (`feedback_streak`).

**D-332 „Heute“ am Alarm-Handy frisch.** Die Liste lädt alle 2 Minuten neu, solange die Seite offen und sichtbar ist, und sofort beim Zurückkommen; „Stand 16:42“ und „Zur Konsole“ stehen darüber. Der Alarm-Push öffnet jetzt `#/alarm?today=1` statt der Konsole.

**D-333 Offline-Liste.** „Offline: n wartet auf Netz …“ klappt zu einer Liste mit Uhrzeit auf (Schritte an Stopps und Meldungen zur Schicht); Meldungen zur Schicht lassen sich einzeln verwerfen.

**D-334 Eigene Zeile im Wochenplan-Link.** „Ich bin …“ auf dem Wochenplan-Link hebt die eigene Zeile hervor; vorbelegt mit dem in der Fahrer-App angemeldeten Fahrer, die Wahl bleibt auf dem Handy.

**D-335 Sparstufe 1.** Ab 75 % hochgerechnet (ab dem 3. des Monats) fragen Kalender-Abos alle 2 statt 1 Stunde; alles andere läuft weiter wie gewohnt. Ab 90 % gilt der Sparmodus (D-280). `/console/health` nennt `saver_level` 0–2, die Konsole zeigt „Sparstufe 1“.

**D-336 Personalnummer.** In der Fahrerkarte lässt sich eine Personalnummer eintragen (`/console/personnel-no`, 1–20 Buchstaben, Ziffern oder Bindestrich, eindeutig; `ops.personnelNo`, keine Migration). Die Lohn-CSV hat die Spalte „Personalnummer“ (je Tag und in der Monatssumme), die Auskunft (D-328) nennt sie, Löschen entfernt sie.

**D-337 Ausgleich verkürzter Ruhe.** Mit der Gaststätten-Ausnahme (D-318) zählt Liefo je Fahrer im laufenden Monat die Ruhezeiten unter 11 h gegen die von mindestens 12 h (ein Tag ohne Schicht zählt als lange Ruhe; `restBalance`). Sind es mehr kurze als lange, zeigt „Stunden diesen Monat“ „Ruhe“ und die Karte „2× unter 11 h Ruhe, erst 1× 12 h und mehr: bis Monatsende ausgleichen“ (`rest_short`).

**D-338 eAU-Erinnerung.** Die Krankmeldung merkt sich ihren ersten Tag (`ops.sick`, Verlängerung behält ihn). Dauert sie länger als 3 Tage, nennt die Fahrer-App den Tag, ab dem eine Krankschreibung vom Arzt nötig ist (`au_due`), und der Krank-Alarm sagt „eAU vom Arzt nötig“. Am Abend des 3. Tags (18-Uhr-Prüfung) bekommt der Fahrer einmal einen Push und die Alarm-Handys ohne Eile „eAU fällig“; „Wieder gesund“ beendet das. Liefo speichert nur Zeitraum und Erinnerung, keine Diagnose, keine Bescheinigung.

**D-339 Schnellantworten.** Auf die Nachricht an ihn allein (D-321) antwortet der Fahrer mit „OK“, „Geht nicht“ oder „Bitte anrufen“ (`/driver/message-reply`); die Konsole zeigt die Antwort, die Alarm-Handys hören sie ohne Eile. Ohne Netz wartet die Antwort wie „Gelesen“ (D-301).

**D-340 Ungelesen noch einmal.** Ist die Nachricht an alle oder an einen Fahrer nach einem Tag ungelesen, kommt sie mit der 18-Uhr-Prüfung einmal wieder (`remindedAt`). „Erinnern“ an der Nachricht an alle schickt sie sofort an alle, die sie noch nicht gelesen haben (`/console/notice-remind`); die Konsole zeigt „erinnert Di., 16:00“.

**D-341 Früher anfangen per Push.** Wird für heute eine Schicht ausgeschrieben oder meldet die Konsole „viel los“ oder Überlast (höchstens alle 5 Minuten je Function-Instanz), bekommen Fahrer, deren Schicht binnen 90 Minuten beginnt und die früher anfangen könnten (D-326), einmal am Tag einen Push mit „ab 17:30“ / „ab 17:00“ (`&earlier=30`, `ops.earlierAsked`; zählt zur Obergrenze D-202).

**D-342 15 freie Sonntage.** Beim Bestätigen einer Sonntagsschicht und beim Übernehmen einer offenen prüft Liefo die gearbeiteten und geplanten Sonntage des Jahres: sind 52 − 15 erreicht, kommt 409 `law` („37 Sonntage im Jahr schon erreicht (15 bleiben frei)“), in der Konsole mit „Trotzdem bestätigen“, für den Fahrer gesperrt (§ 11 Abs. 1 ArbZG).

**D-343 Schnitt über 24 Wochen.** „Sonntage und lange Wochen“ nennt die durchschnittliche Woche der letzten 24 Wochen samt geplanter Schichten (`avg_24w_min`) und warnt über 48 h (§ 3 ArbZG).

**D-344 Woche fürs Restaurant.** Das Tablet hat neben „Gestern“ „Letzte 7 Tage“ (`GET /api/v1/week`): Bestellungen und zugestellte, Ø Wartezeit der Fahrer an der Theke (nach Zustellungen gewichtet), später fertig als geplant und wie oft Fahrer das Restaurant in 30 Tagen als langsam gemeldet haben (D-330; ohne Migration „–“).

**D-345 Lange an der Theke als Alarm.** Steht ein Fahrer 15 Minuten an einem Abholstopp, schickt die Konsole einmal je Stopp `/console/counter-alarm`; die Alarm-Handys hören ohne Eile „Lea wartet seit 15 min bei Burgerwerk“ (`ops.counterAlarm`, einen Tag gemerkt).

**D-346 Ausschreiben vom Alarm-Handy.** „Heute“ am Alarm-Handy zeigt bei „fehlt“ und „nicht gemeldet“ „Rest ausschreiben“ (`/alarm/today-open`, das Handy weist sich wieder mit seinem Endpoint aus): ab der nächsten halben Stunde, mindestens 1 h, nicht doppelt; im Protokoll mit Rücknahme, die anderen Alarm-Handys hören es.

**D-347 Nachrichtenverlauf.** Je Fahrer bleiben die letzten zehn Nachrichten aus 30 Tagen mit gelesen und Antwort (`ops.directLog`); in der Fahrerkarte unter „Verlauf“ (`/console/driver-messages`), in der Auskunft (D-328) enthalten, beim Löschen weg.

**D-348 Weitere Gruppen.** Die Nachricht der Disposition geht auch an „Eingeteilte diese Woche“ (heute bis Sonntag) und „Eingeteilte am Wochenende“ (Samstag und Sonntag dieser Woche).

**D-349 Ehemalige Fahrer.** Die Checkliste listet Fahrer, deren letzte Schicht in den Tagesberichten über ein halbes Jahr zurückliegt und die keine Schicht oder keinen Wunsch mehr haben (`former` in `/console/setup`), mit Auskunft und Löschen (D-328) direkt daneben.

**D-350 Smoke-Test nach dem Deploy.** Der CI-Job `functions` (D-316) prüft nach dem Deploy außer `/health` auch, dass `/api/v1/orders` ohne Key, `/driver/wishes` ohne Anmeldung und `/console/wishes` ohne Token 401 antworten und ein falscher Wochenplan-Link 404.

**D-351 Sicherung.** „Sicherung herunterladen“ in der Checkliste (`/console/backup`): Liefos eigene Tabellen (Schichtplan, offene Schichten, Einstellungen, Vorlagen, Stundenzettel-Bestätigungen, Bargeld, Rückmeldungen, Anfragen, Übernahmen, Aufrufe) als JSON in Seiten zu 1 000 Zeilen, dazu die Tagesberichte von 62 Tagen und die Personalnummern; ohne Push-Abos, Anmelde-Token, Kalender-Links und Schlüssel. Fehlende Tabellen stehen unter `skipped`.

**D-352 Eigene Schichten in den Kalender.** Ist auf dem Wochenplan-Link „Ich bin …“ gewählt (D-334), lädt „In meinen Kalender“ die eigenen bestätigten Schichten als .ics, ohne Anmeldung.

**D-353 Tablet spart mit.** Lesende Antworten fürs Tablet tragen `X-Liefo-Saver: 1` oder `2` (Sparstufe 1, D-335, oder Sparmodus); das Tablet fragt dann alle 30 statt 20 s, im Sparmodus alle 60 s.

**D-354 Zufriedenheit im Wochenbericht.** Der Wochenbericht nennt den Anteil der guten Rückmeldungen der Woche und der Vorwoche („Zufriedenheit 75 % (Vorwoche 60 %)“).

**D-355 Tablet bittet um „Gleich fertig“.** Wartet der Fahrer schon an der Theke und ist die Bestellung noch nicht fertig, stehen die Knöpfe hervorgehoben mit „Fahrer wartet – kurz Bescheid geben“. Nebenbei: die Meldung nach einem Tipp am Tablet bleibt stehen, statt vom Neuladen gelöscht zu werden.

**D-356 DATEV-Export.** Neben der Lohn-CSV schreibt „DATEV“ den Monat als ASCII-Import für DATEV LODAS (`datevLodas`): Kopf mit Berater- und Mandanten-Nr. (unter „Spalten“, im Browser gemerkt), Satzbeschreibung `u_lod_bwd_buchung_standard` mit Personalnummer, Abrechnungsmonat, Wert, Bearbeitungsschlüssel (1 Stunden, 2 Beträge) und eigener Lohnart. Eine Zeile je Fahrer und Lohnart mit Ziffern-Nummer (D-329) und Wert ungleich 0. Fahrer ohne Personalnummer aus Ziffern und Spalten ohne Lohnart stehen als Kommentarzeile darin und in der Meldung darunter. Ohne Umlaute, damit der ANSI-Import nicht stolpert.

**D-357 Monats-Check vor der Lohnabrechnung.** Vor Lohn-CSV und DATEV prüft die Konsole den gewählten Monat (`monthCheck`): offene Einwände der Fahrer (D-149), Fahrer mit Stunden ohne Personalnummer, Ruhe unter 11 h, die der Monat nicht ausgeglichen hat (aus den Tagesberichten, `monthRests`), und Krankheitstage ohne eAU (D-359). Gibt es etwas, steht die Liste über den Knöpfen mit „Trotzdem herunterladen“; sonst lädt die Datei sofort.

**D-358 Wöchentliche Sicherung.** Die 18-Uhr-Prüfung legt einmal pro Woche die Sicherung (D-351) als JSON in den privaten Bucket `liefo-backups` desselben Supabase-Projekts (die erste Sicherung legt ihn an, nur die Service-Role kommt heran); die letzten 4 bleiben. Weil die 18-Uhr-Prüfung erst mit einem gekoppelten Handy läuft, prüft auch das Laden der Checkliste (`/console/setup`), ob eine Sicherung fällig ist. In der Checkliste unter „Sicherungen“: Liste, „Jetzt sichern“ und ein Schalter, um die wöchentliche Sicherung abzuschalten (`ops.backupAt`, `ops.backupOff`; `/console/backups`, `/console/backup-now`, `/console/backup-auto`). Kein weiteres Konto, kein Dritter.

**D-359 eAU abgerufen.** Krankmeldungen bleiben 400 Tage im Protokoll (`ops.sickLog`: erster und letzter Tag, „Wieder gesund“ kürzt auf gestern). Dauert eine länger als 3 Kalendertage, zeigt die Fahrerkarte „Krank Do., 03.12.–So., 06.12.: eAU abgerufen“ zum Abhaken (`/console/eau`). Die Lohn-CSV hat die Spalte „eAU fehlt“ (je Tag „fehlt“ an Krankheitstagen ohne Haken, im Monat die Zahl der Tage); die Auskunft (D-328) enthält die Krankmeldungen.

**D-360 Ausgleich im Vorschlag.** Mit der Gaststätten-Ausnahme (D-318) plant Liefo selbst keine weitere Ruhe unter 11 h, solange eine frühere des Monats nicht durch eine Ruhe ab 12 h ausgeglichen ist (`makeUpBlocker`, § 5 Abs. 2 ArbZG): Vorschlag, Standardwoche, Tausch ohne Freigabe und Einteilen nennen „frühere verkürzte Ruhe noch nicht ausgeglichen“; beim Bestätigen kommt 409 `law` mit „Trotzdem bestätigen“.

**D-361 Wer nicht gelesen hat.** Die Nachricht an alle zeigt neben „gelesen: …“ auch „nicht gelesen: Can, Ida“ (`unread_names`): bei einer Gruppe deren Fahrer, bei „alle“ die Fahrer mit Handy oder Wunsch ab heute.

**D-362 Nachricht an mehrere.** In „Nachricht an alle Fahrer“ führt „Ausgewählte Fahrer …“ zu Häkchen je Fahrer; die Nachricht geht als Einzelnachricht (D-321) an jeden, mit Antwortknöpfen und Verlauf (`/console/driver-message` mit `driver_ids`, 1 bis 50).

**D-363 Meine Daten in der Fahrer-App.** „Meine Daten herunterladen“ im Bereich Wünsche gibt dem Fahrer dieselbe Auskunft wie der Konsole (`/driver/my-data`, Art. 15 DSGVO) als JSON-Datei.

**D-364 Sonntage in der Fahrer-App.** Begrenzt das Gesetz die Sonntage (52 − 15 frei − gearbeitet − geplant ist weniger als die Sonntage, die das Jahr noch hat), zeigt die App „Sonntage: noch 1 in diesem Jahr möglich“ (`sundays_left`, je Function-Instanz 10 Minuten gemerkt).

**D-365 Vorlagen für Einzelnachrichten.** Die Fahrerkarte hat „Als Vorlage“ und „Vorlage …“ wie die Nachricht an alle (`liefo-message-templates`, im Browser). `{Name}` im Text wird beim Senden zum Vornamen des Fahrers, auch bei mehreren (D-362).

**D-366 Zurückholen aus einer Sicherung.** Unter „Sicherungen“: Sicherung aus dem Bucket oder eine heruntergeladene Datei, Tabelle wählen, „Vorschau“ zeigt Zeilen in der Sicherung und jetzt, neu, überschrieben, gleich. Erst mit dem eingetippten Tabellennamen schreibt „Zurückholen“ die neuen und abweichenden Zeilen per Schlüssel (`/console/restore`, `RESTORE_KEYS`); gelöscht wird nichts, unbekannte Spalten fallen weg, im Protokoll (D-218) vermerkt. Tabellen mit laufender Nummer (offene Schichten, Bargeld, Anfragen) gehen nicht.

**D-367 Ehemalige automatisch löschen.** Einschaltbar unter „Sicherungen“ (`/console/former-auto`, aus ab Werk): 14 Tage vor 12 Monaten ohne Schicht hören die Alarm-Handys „Ehemalige werden gelöscht … am 22.12.2026“, die Checkliste zeigt das Datum; danach löscht die 18-Uhr-Prüfung wie „Daten löschen“ (D-328), nicht bei bestätigten Schichten oder offenem Bargeld. Wer wieder eine Schicht hat, fällt aus der Liste.

**D-368 Theken-Wartezeit je Restaurant.** Unter „Restaurant langsam“ steht „Ø an der Theke (7 / 30 Tage)“ je Restaurant aus den Tagesberichten, nach Zustellungen gewichtet, das langsamste zuerst (`counter_waits`).

**D-369 Ton bei Ankunft.** Mit „Ton“ an spielt das Tablet drei tiefe Töne, wenn ein Fahrer neu an der Theke steht (nicht für die beim Anmelden schon wartenden); abschaltbar mit „Fahrer da“.

**D-370 Woche als Bon.** „Letzte 7 Tage“ am Tablet hat „Als Bon drucken“ für den 80-mm-Drucker wie der Tagesabschluss (D-116).

**D-371 „Jetzt an alle“ am Alarm-Handy.** „Heute“ am Alarm-Handy zeigt jede offene Schicht mit „Jetzt an alle“ (`/alarm/today-open-all`, das Handy weist sich mit seinem Endpoint aus): wie in der Konsole (D-188) alle Fahrer ohne Schicht, die noch nichts gehört haben, sofort.

**D-372 Einstellungen mitnehmen.** „Einstellungen dieser Konsole: Exportieren / Importieren“ unter „Sicherungen“: Lohn-CSV mit Spalten, Lohnarten und DATEV-Nummern, Vorlagen für Nachrichten an alle und an Einzelne, Nachtruhe als JSON (`consoleSettings`). Beim Import nur diese Schlüssel mit passendem Wert, nie Token oder Schlüssel.

**D-373 Sparstufe 1 für die Konsole.** Ab 75 % hochgerechnet (D-335) sagt `/console/pull` `saver_level: 1`; die Konsole fragt dann ohne Realtime alle 7 statt 5 Sekunden.

**D-374 Lesen und eAU im Wochenbericht.** Der Wochenbericht nennt „Einzelnachrichten 7 Tage: 4 von 5 gelesen, im Mittel nach 15 min“ (Median aus `readAt`) und „eAU noch nicht abgerufen: 1“.

**D-375 Nach „Geht nicht“ ausschreiben.** Antwortet ein Fahrer „Geht nicht“, zeigt seine Karte seine nächste Schicht mit „Ausschreiben“ (`/console/shift-reopen`): abgesagt („Neu ausgeschrieben: Fahrer kann nicht“, zählt als Absage), zuerst an die Warteliste (D-220), sonst an alle anderen; der Fahrer hört es per Push.

**D-376 Monats-Check mit Bargeld und Bestätigung.** Der Monats-Check vor Lohn-CSV und DATEV (D-357) nennt zusätzlich „Bargeld offen: Lea 2,50 €“ (Tage mit kassiertem und abgegebenem Betrag im Bericht) und „Stundenzettel nicht bestätigt: …“ (Fahrer mit Stunden ohne Bestätigung, D-149).

**D-377 Gescheiterte Sicherung.** Scheitert die tägliche Sicherung (D-358), merkt sich der Server den Fehler (`backupError`) und schickt einmal einen ruhigen Alarm „Liefo: Sicherung gescheitert“; Checkliste und „Sicherungen“ zeigen „Letzte Sicherung gescheitert (Zeit): Fehler“. Die nächste gelungene Sicherung löscht den Fehler.

**D-378 Sicherung herunterladen.** Jede Sicherung in der Liste hat „herunterladen“ (`/console/backup-get`, nur gültige Namen aus dem Bucket); die Datei taugt auch für „Zurückholen aus Datei“ (D-366).

**D-379 Monat abschließen.** Nach dem Lohnexport „Monat abschließen“ (`/console/month-close`): gespeichert werden Stunden, Verdienst und Krankstunden je Fahrer (13 Monate). Danach zeigen die Zeile unter dem Export und der Monats-Check „Seit dem Abschluss geändert: Lea +0,5 h +7,00 €“ als Korrekturliste; „Neu abschließen“ übernimmt den neuen Stand.

**D-380 Personalnummern aus CSV.** „Personalnummern aus CSV“ liest eine Zeile je Fahrer (Vorname oder Fahrer-ID; Nummer, Trenner `;`, `,` oder Tab, Kopfzeile erlaubt) und schreibt per `/console/personnel-nos`; unbekannte Namen, ungültige und doppelte Nummern werden genannt und nicht übernommen.

**D-381 eAU überfällig.** Ist 3 Tage nach dem Ende einer Krankmeldung die eAU nicht abgehakt (D-359), hört die Disposition einmal „Liefo: eAU fehlt noch“ (18-Uhr-Prüfung); die Fahrerkarte markiert die Zeile „(überfällig)“.

**D-382 Krankheitstage 12 Monate.** Die Fahrerkarte zeigt „Krank in 12 Monaten: N Tage“ aus den Krankmeldungen; ab 42 Tagen mit Hinweis „Entgeltfortzahlung prüfen (§ 3 EFZG, je Krankheit)“. Ob es dieselbe Krankheit ist, weiß Liefo nicht; der Hinweis ersetzt keine Prüfung.

**D-383 Antwort bis.** Eine Einzelnachricht kann eine Frist haben (30 min bis 24 h, `due_min`). Der Fahrer sieht „Bitte antworten bis 18:00.“; ohne Antwort zur Frist hören die Alarm-Handys einmal „Liefo: keine Antwort“. Geprüft wird beim Abruf einer offenen Konsole (höchstens einmal je Minute) und in der 18-Uhr-Prüfung.

**D-384 Krankmeldungen in der Fahrer-App.** Unter „Meine Schichten“ stehen die Krankmeldungen der letzten 62 Tage mit „✓ eAU liegt vor“ oder „eAU noch nicht abgerufen – bitte beim Arzt melden lassen“.

**D-385 Fahrergruppen.** Beim Senden an ausgewählte Fahrer (D-362) speichert „Als Gruppe speichern“ die Auswahl unter einem Namen („Abendteam“) auf diesem Rechner; „Gruppe …“ wählt sie wieder aus. Gruppen reisen mit dem Einstellungs-Export (D-372).

**D-386 „Fahrer gleich da“.** Das Tablet zeigt an der Bestellung „Fahrer gleich da“, sobald die Ankunft des Fahrers höchstens 3 Minuten entfernt ist und er noch nicht wartet.

**D-387 Hinweis bei langer Wartezeit.** Warten Fahrer an diesem Restaurant in den letzten 7 Tagen im Schnitt über 6 Minuten an der Theke (`GET /api/v1/week`), zeigt das Tablet einmal beim Öffnen einen Hinweis darauf.

**D-388 Zuschlag am Alarm-Handy.** „Heute“ am Alarm-Handy hat je offener Schicht „+5 € Zuschlag“ (`/alarm/today-open-bonus`, wie der Zuschlag-Knopf D-177); braucht die Spalte `open_shifts.bonus_cents`, sonst 503 mit Hinweis auf die Migration.

**D-389 Einen Fahrer zurückholen.** Beim Zurückholen (D-366) lässt sich für Tabellen mit Fahrer-ID ein Fahrer wählen; dann werden nur seine Zeilen verglichen und geschrieben.

**D-390 Datenschutz-Protokoll.** Auskunft durch die Konsole und durch den Fahrer selbst, Löschen (von Hand und nach 12 Monaten) und Zurückholen werden mit Zeit und Fahrer im Betriebszustand protokolliert (höchstens 200 Einträge, 3 Jahre); „Sicherungen“ zeigt die letzten 50.

**D-391 Wichtige Nachricht bestätigen.** „Wichtig: Fahrer bestätigen lassen“ bei der Nachricht an alle: der Fahrer sieht „Wichtig: bitte bestätigen“ mit „Gelesen und verstanden“, die Konsole „bestätigt: Lea Di., 15:05“ je Fahrer mit Uhrzeit.

**D-392 Antwortbilanz.** Die Fahrerkarte zeigt die Antworten auf Einzelnachrichten der letzten 30 Tage: „1× OK, 3× „Geht nicht“, 0× „Bitte anrufen“, 1× keine“.

**D-393 DATEV-Vorschau.** Vor dem DATEV-Download erscheint immer eine Tabelle der Zeilen (Fahrer, Personalnummer, Lohnart, Spalte, Stunden oder Euro, Wert), zusammen mit dem Monats-Check.

**D-394 Fahrer suchen.** Über „Stunden diesen Monat“ steht „Fahrer suchen …“: der Anfang des Vornamens filtert die Tabelle, bei genau einem Treffer öffnet sich seine Karte.

**D-395 Eigener 24-Wochen-Schnitt.** Die Fahrer-App zeigt „Schnitt der letzten 24 Wochen: X h pro Woche“ (gefahrene Zeit, wie D-364 aus den Tagesberichten); über 48 h mit „sprich mit der Disposition“ (§ 3 ArbZG).

**D-396 Korrekturdatei.** Ist ein abgeschlossener Monat (D-379) seitdem geändert, stehen neben der Korrekturzeile „Korrektur-CSV“ (Fahrer, Personalnummer, Stunden, Verdienst, Krankstunden als Differenz mit Vorzeichen) und „Korrektur-DATEV“ (LODAS wie D-356, nur Differenzen, negative Werte mit Minus; Stunden auf die Lohnart von „Stunden“, sonst „Arbeitszeit“). Ob LODAS negative Bewegungsdaten so annimmt, mit dem Steuerbüro prüfen.

**D-397 Zurückholen rückgängig.** Vor dem Schreiben legt `/console/restore` den Rückweg in den Bucket (`undo-<Tabelle>-<Datum>.json`: geänderte Zeilen wie vorher, Schlüssel der neuen). Geht das nicht, wird nichts geschrieben (503). „Zurückholen rückgängig“ (`/console/restore-undo`, nur das letzte, 7 Tage) schreibt die alten Zeilen zurück und löscht die neu angelegten (`db.deleteRows`). Rückwege zählen nicht als Sicherung (`isBackupName`) und werden nicht mitgezählt oder gelöscht.

**D-398 Lesetest der Sicherung.** Einmal pro Woche und gleich nach jeder neuen Sicherung liest der Server die neueste ganz (`backupCheck`, `backupSummary`): Tabellen und Zeilen stehen unter „Sicherungen“; ist sie nicht lesbar, hören die Alarm-Handys einmal „Liefo: Sicherung nicht lesbar“.

**D-399 24-Wochen-Schnitt in der Konsole.** Der Plan nennt Fahrer mit über 45 h Schnitt der letzten 24 Wochen (`avg_24w`, `avg24ByDriver`, je Worker 10 Minuten gemerkt): Zeile über „Stunden diesen Monat“, Pille „Ø 49,2 h“ und Zeile in der Fahrerkarte. Bestätigen einer Schicht, mit der der Schnitt über 48 h steigt, antwortet 409 `law` wie D-298 und geht nur mit „Trotzdem“ (§ 3 ArbZG).

**D-400 Erinnerung vor der Antwortfrist.** 15 Minuten vor der Frist einer Einzelnachricht (D-383) bekommt der Fahrer einmal „Bitte antworten bis 18:00“ (`dueRemindedAt`); geprüft wie D-383 beim Abruf einer offenen Konsole und in der 18-Uhr-Prüfung.

**D-401 Wichtige Nachricht bei „Bin dabei“.** Ist eine wichtige Nachricht (D-391) nicht bestätigt, steht sie in der Fahrer-App an der heutigen Schicht neben „Bin dabei“ mit „Gelesen und verstanden“. Nach einem Tag ohne Bestätigung geht sie einmal erneut an die, die fehlen; für wichtige Nachrichten sofort nach Ablauf des Tages, nicht erst um 18 Uhr.

**D-402 Fahrergruppen für alle Konsolen.** Gruppen liegen im Betriebszustand (`/console/driver-groups`, höchstens 20, je 200 Fahrer), stehen unter „An“ als „Gruppe Abendteam“ und gehen dort als Nachricht an alle mit Lesebestätigung (D-391) an nur diese Fahrer. Gruppen von D-385 aus dem Browser übernimmt ein Knopf.

**D-403 Datenschutz-Protokoll als CSV.** „Als CSV“ im Datenschutz-Protokoll lädt alle Einträge (`/console/privacy-log`, bis 200) mit Zeit, Art, Fahrer, Detail (Rechenschaftspflicht, Art. 5 Abs. 2 DSGVO). Dabei behoben: Einträge gingen verloren, solange es noch keinen Betriebszustand gab.

**D-404 Sicherung mit Passwort.** Mit einem Passwort (mind. 8 Zeichen) unter „Sicherungen“ wird jede heruntergeladene Sicherung im Browser verschlüsselt (AES-GCM, Schlüssel per PBKDF2-SHA256, `ui/backupCrypto.ts`), Dateiname `….verschluesselt.json`. „Zurückholen aus Datei“ erkennt verschlüsselte Dateien und braucht dasselbe Passwort. Das Passwort wird nirgends gespeichert; ohne es ist die Datei verloren. „Sicherung herunterladen“ (D-351) bleibt unverschlüsselt.

**D-405 Monat nicht abgeschlossen.** Ab dem 5. des Folgemonats zeigt die Checkliste „11/2026 ist noch nicht abgeschlossen“, wenn der Vormonat Tagesberichte hat und nicht abgeschlossen ist (`month_open`); die Alarm-Handys hören es einmal je Monat in der 18-Uhr-Prüfung.

**D-406 DATEV-Summen.** Unter der DATEV-Vorschau (D-393) stehen die Summen je Lohnart mit dem Vormonat aus den geladenen Berichten (62 Tage) und der Änderung in Prozent; ab 25 % hervorgehoben.

**D-407 Meine Nachrichten.** Die Fahrer-App zeigt unter „Meine Schichten“ die Nachrichten an alle (nur die an ihn gingen, `ops.noticeLog`, 30 Tage) und an ihn (D-347) mit Bestätigung und Antwort (`/driver/messages`).

**D-408 Noch krank bis.** Wer krank gemeldet ist, sieht neben „Wieder gesund“ „Noch krank bis …“ (1 bis 7 Tage ab heute). Es bleibt dieselbe Krankmeldung (erster Tag und eAU-Prüfung bleiben); die Disposition hört „Liefo: Krankmeldung verlängert“.

**D-409 Ton „Fahrer gleich da“.** Mit „Ton“ an spielt das Tablet zwei kurze hohe Töne, wenn ein Fahrer 3 Minuten entfernt ist (D-386), einmal je Bestellung und nicht für die beim Anmelden schon nahen.

**D-410 Theke je Stunde.** Der Tagesbericht hält je Restaurant die Wartezeit an der Theke je Stunde der Ankunft (`counterByHour`, ab 14.12.2026). „Letzte 7 Tage“ am Tablet zeigt sie gewichtet (`wait_by_hour`), die längste über 6 Minuten hervorgehoben.

**D-411 Zuschlagsstufen am Alarm-Handy.** „Heute“ am Alarm-Handy hat +3, +5 und +10 € je offener Schicht (bis zum Höchstwert der Schicht oder 20 €) und „zurück“ für den letzten Zuschlag vom Alarm-Handy, solange niemand übernommen hat; die Rücknahme schickt keinen Push (`ops.alarmBonus`, `/alarm/today-open-bonus-undo`).

**D-412 Offenes Bargeld abrechnen.** Der Monats-Check nennt Fahrer mit offenem Bargeld als Knöpfe; ein Tipp öffnet die Bargeld-Abgabe des Tages mit diesem Fahrer, „aus dem Monat offen 2,50 €“ und dem Betrag vorausgefüllt.

**D-413 Suche nach Personalnummer.** „Fahrer suchen“ findet auch die Personalnummer; die Auswahl beim Senden an Ausgewählte hat einen Filter nach Name oder Personalnummer.

**D-414 Personalnummern als CSV.** „Personalnummern als CSV“ schreibt die eingetragenen Nummern im Format von D-380 (Fahrer;Nummer).

**D-415 Nachrichten in der Checkliste.** Die Checkliste nennt die letzte wichtige Nachricht mit „5 von 7 bestätigt, fehlt: …“ und die Einzelnachrichten, deren Antwort erwartet wird, mit Frist und „überfällig“ (`notice_confirm`, `due_open`).

**D-416 Zeilen weg seit der letzten Sicherung.** Die Leseprobe nach der wöchentlichen Sicherung (D-398) vergleicht die Zeilen je Tabelle mit der Sicherung davor. Hatte eine Tabelle vorher mindestens 20 Zeilen und jetzt unter 80 % davon, steht sie unter „Sicherungen“ („shift_wishes 120 → 40“), und die Alarm-Handys hören einmal ruhig „Liefo: Daten verschwunden?“. Gezählt wird nur, nichts wird zurückgeholt.

**D-417 Heute zu tun.** Über der Konsole steht eine Leiste mit dem, was heute ansteht: fehlende eAU, überfällige Antworten, unbestätigte wichtige Nachricht, offener Vormonat, Sicherung prüfen, ehemalige Fahrer. Jeder Eintrag ist ein Knopf und öffnet die Stelle (Fahrerkarte, Sicherungen, Monats-Check). Ohne Einträge keine Leiste.

**D-418 Nachweis der Unterweisung.** Wichtige Nachrichten mit Bestätigung (D-391) bleiben mit Empfängern und Bestätigungszeit 3 Jahre im Protokoll (höchstens 100), die übrigen weiter 30 Tage. „Bestätigungen als CSV“ schreibt je Nachricht und Fahrer „Gesendet;Nachricht;Fahrer;bestätigt am“ (oder „nicht bestätigt“), als Nachweis nach § 12 ArbSchG (`/console/notice-confirmations`). Empfänger und Zeitpunkt werden ab dem 14.12.2026 gespeichert; ältere wichtige Nachrichten stehen ohne Fahrer in der Datei.

**D-419 Kind krank.** In der Krankmeldung gibt es „Kind krank“ (§ 45 SGB V). Die Disposition hört „Liefo: Kind krank gemeldet“, die Schichten werden wie bei Krankheit frei, im Tagesbericht steht „Kind krank gemeldet“. Es zählt nicht zu den eigenen Krankheitstagen (D-382), braucht keine eAU-Erinnerung des Fahrers und steht in der Lohn-CSV in einer eigenen Spalte „Kind krank (Std. laut Plan)“, nicht in „Krank“. Die Bescheinigung der Kinderarztpraxis geht wie bisher an die Krankenkasse, Liefo prüft sie nicht.

**D-420 Antwort in eigenen Worten.** Unter einer Einzelnachricht kann der Fahrer neben den drei Schnellantworten (D-339) einen eigenen Satz schicken, höchstens 140 Zeichen. Die Fahrerkarte zeigt „Antwort: „…““, die Antwortbilanz (D-392) zählt „eigene Worte“.

**D-421 Vorschlag ohne Überstunden-Schnitt.** „Plan vorschlagen“ lässt Fahrer aus, die im 24-Wochen-Schnitt (D-343) über 46 Stunden liegen, und nennt sie darunter. Von Hand einteilen bleibt möglich.

**D-422 Wochenrest nach dem Gesetz.** Die Fahrer-App zeigt unter „Meine Wünsche“, wie viele Stunden diese Woche noch gehen: höchstens 60 h in der Woche und 48 h im 24-Wochen-Schnitt (§ 3 ArbZG), gezählt mit gefahrenen und eingeteilten Schichten. Die Zeile erscheint erst unter 20 Stunden Rest.

**D-423 Ganze Sicherung verschlüsselt.** Ist unter „Sicherungen“ ein Passwort eingetragen (D-404), lädt auch „Sicherung herunterladen“ in der Checkliste (D-351) verschlüsselt (`….verschluesselt.json`).

**D-424 Korrektur nur mit Grund.** Ist ein abgeschlossener Monat seitdem geändert (D-379), braucht „Neu abschließen“ einen Grund (mindestens 3 Zeichen). Grund und Änderung stehen im Verlauf des Monats (`history`) und in der Korrektur-CSV in der Spalte „Grund“; der Server lehnt ein Neu-Abschließen mit Änderung ohne Grund ab.

**D-425 Gruppen nach Fahrzeug.** Nachrichten an alle gehen auch an „nur Fahrrad“, „nur E-Bike“ oder „nur Auto“, nach dem Fahrzeug des Fahrers. Die Gruppen füllen sich selbst.

**D-426 Aufbewahrung in der Checkliste.** „Wie lange was bleibt“ listet die Aufbewahrungsfristen aus dem Code (Fotos, Wünsche, Nachrichten, Protokolle, Sicherungen). Tagesberichte werden nicht automatisch gelöscht, weil sie Lohnunterlagen sind. Die Liste ist eine Auskunft, sie stellt nichts ein.

**D-427 Zurückholen Feld für Feld.** Die Vorschau beim Zurückholen (D-366) zeigt für bis zu 5 geänderte Zeilen die abweichenden Felder mit „jetzt“ und „Sicherung“.

**D-428 DATEV je Zeile gegen den Vormonat.** Die DATEV-Vorschau (D-393) hat je Fahrer und Lohnart eine Spalte „Vormonat“ aus den geladenen Berichten; über 50 % Abweichung ist die Zeile markiert, ohne Vormonat steht „–“.

**D-429 Früher fertig melden.** Wartet ein Fahrer am Tablet in der aktuellen Stunde im Schnitt der letzten 7 Tage (D-410) über 6 Minuten, steht oben „Jetzt (13 Uhr) warten Fahrer hier im Schnitt 7,5 min an der Theke: Essen früher fertig melden.“

**D-430 Countdown am Tablet.** Hinter „kommt gegen 13:32“ steht „(in 12 min)“, minütlich neu.

**D-431 Überfällig am Alarm-Handy.** „Heute“ am Alarm-Handy nennt überfällige Antworten auf Einzelnachrichten und wer die letzte wichtige Nachricht nicht bestätigt hat.

**D-432 Bargeld-Quittung für den Monat.** „Bargeld-Quittung (Monat)“ druckt je Fahrer die Tage mit Bargeld, eingenommen und abgegeben, den offenen Rest und Zeilen für zwei Unterschriften.

**D-433 Vorlagen mit Frist.** Eine gespeicherte Vorlage für Einzelnachrichten (D-365) merkt sich die Antwortfrist (D-383) und setzt sie beim Auswählen.

**D-434 Personalnummer für DATEV.** Beim Eintragen und beim Import warnt die Konsole, wenn eine Personalnummer nicht 1 bis 5 Ziffern hat; gespeichert wird sie trotzdem.

**D-435 Ungelesen oben.** Die Fahrer-App zeigt im Kopf „✉ 2“ für ungelesene Nachricht an alle und Einzelnachricht; nach Lesen oder Antworten zählt sie herunter.

**D-436 Kind krank zählt nicht gegen ihn.** Die Zuverlässigkeit über 30 Tage zählt Krankmeldungen für ein Kind (D-419) getrennt von der eigenen Krankheit (`child`). Wie Krankheit sind sie weder Schicht noch Absage noch „nicht da“. Die Fahrerkarte zeigt „Kind krank (30 Tage): 1× – zählt nicht als Fehlen“, die Hinweise am Schichtplan lassen es aus.

**D-437 Offene Schicht nur im Wochenrahmen.** „Übernehmen“ einer offenen Schicht (auch ein Teil, D-221) prüft, was das Gesetz in der Woche dieser Schicht noch lässt: höchstens 60 h in der Woche und 48 h im Schnitt über 24 Wochen (§ 3 ArbZG), mit gefahrenen und bestätigten Schichten. Passt sie nicht, antwortet der Server 409 „Diese Woche gehen für dich noch 5 h …“.

**D-438 Unterweisung jährlich wiederholen.** Eine wichtige Nachricht mit Bestätigung (D-391), die 335 Tage alt ist und seitdem nicht mit demselben Text wieder ging, steht in der Checkliste unter „Unterweisung wiederholen (mindestens jährlich, § 12 ArbSchG)“ mit „Erneut senden (wichtig, an alle)“ und in „Heute zu tun“ (`notice_repeat`, höchstens 3).

**D-439 Unterweisung für neue Fahrer.** Wichtige Nachrichten an alle aus den letzten 12 Monaten, die ein Fahrer nicht bestätigt hat, stehen oben in seiner App mit „Gelesen und verstanden“, auch wenn er erst später dazukam (`instructions` in `/driver/wishes`, `/driver/instruction-confirm`). Sie zählen im Ungelesen-Zähler (D-435) mit.

**D-440 Unterweisungen je Fahrer.** Die Fahrerkarte zeigt „Unterweisungen: 3 von 4 bestätigt“. Gezählt werden die wichtigen Nachrichten an ihn, die er bestätigt hat, und die an alle aus den letzten 12 Monaten (`instructions` im Plan). Die DSGVO-Auskunft (D-328) enthält sie mit dem Zeitpunkt der Bestätigung.

**D-441 Doppelte Personalnummer.** Die Fahrerkarte warnt „Gleiche Personalnummer wie Lea“, der Import (D-380) nennt „gleiche Nummer bei Lea und Can (17)“. Gespeichert wird trotzdem.

**D-442 Aus der Sicherung davor ansehen.** Meldet der Lesetest weniger Zeilen als in der Sicherung davor (D-416), hat jede betroffene Tabelle einen Knopf „… aus liefo-2026-11-30-1800 ansehen“: er wählt diese Sicherung und Tabelle und zeigt die Vorschau (D-366). Zurückgeholt wird erst nach der Bestätigung.

**D-443 Zahl auf dem App-Symbol.** Die Fahrer-App setzt die Zahl der ungelesenen Nachrichten und offenen Unterweisungen auch auf das App-Symbol (Badging API). Das geht auf dem iPhone ab iOS 16.4, wenn Liefo zum Home-Bildschirm hinzugefügt ist und Mitteilungen erlaubt sind; Android zeigt stattdessen selbst einen Punkt bei ungelesenen Benachrichtigungen.

**D-444 Bargeld im Monat bestätigen.** „Mein Monat“ zeigt das Bargeld des Monats (kassiert, abgegeben, offen) mit „Bargeld stimmt“ (`/driver/cash-ack`). Der Server rechnet die Summen selbst aus den Tagesberichten und speichert sie mit der Uhrzeit, 13 Monate lang (`ops.cashAcks`). Die Bargeld-Quittung (D-432) zeigt „In der Fahrer-App bestätigt am …“ oder was sich seitdem geändert hat; sie ersetzt keine Unterschrift.

**D-445 Auf seine Worte antworten.** Hat ein Fahrer in eigenen Worten geantwortet (D-420), hat die Fahrerkarte „Antworten“. Die neue Nachricht trägt sein Zitat, die App zeigt „Auf deine Antwort „…“:“ darüber (`re_id`, `re`).

**D-446 Heute zu tun ausblenden.** Jeder Eintrag in „Heute zu tun“ (D-417) hat „×“ und bleibt auf diesem Rechner bis morgen weg (`liefo-todo-hidden`).

**D-447 Aufbewahrung mit Zahlen.** Die Liste der Löschfristen (D-426) zeigt, wo Liefo zählen kann, wie viele Einträge es gibt und den ältesten: Einzelnachrichten, Nachrichten an alle, Datenschutz-Protokoll, Krankmeldungen, Sicherungen, Bargeld-Bestätigungen. So sieht man, ob das Aufräumen läuft.

**D-448 Kind-krank-Tage im Jahr.** Die Fahrerkarte zeigt „Kind krank 2026: 3 Tage“ aus dem Krankmeldungs-Protokoll, Kalendertage bis heute. Wie viele Tage die Krankenkasse zahlt, prüft Liefo nicht.

**D-449 Lange Stunden an der Theke in der Konsole.** „Ø an der Theke“ (D-368) nennt je Restaurant die Stunden der letzten 7 Tage über 6 Minuten Wartezeit (`slow_hours`, höchstens 3), aus denselben Daten wie das Tablet (D-410, D-429).

**D-450 DATEV-Zeilen als geprüft abhaken.** Auffällige Zeilen der DATEV-Vorschau (D-428) haben ein Häkchen „geprüft“. Ist eine nicht abgehakt, fragt der Download einmal nach; der zweite Klick lädt trotzdem.

**D-451 Vorlagen merken wichtig und Empfänger.** Eine Vorlage für Nachrichten an alle speichert, ob sie wichtig ist und an wen sie geht; beim Wählen wird beides gesetzt (`liefo-notice-template-opts`, auch im Einstellungs-Export D-372).

**D-452 Nur einzelne Felder zurückholen.** In der Vorschau des Zurückholens (D-427) lassen sich Felder ankreuzen. „Vorschau nur damit“ und „Zurückholen“ übernehmen dann nur diese Felder in die geänderten Zeilen; der Rest der Zeile bleibt, neue Zeilen werden nicht angelegt (`fields`).

**D-453 Zeilen täglich zählen.** Einmal am Tag (beim Laden der Checkliste und in der 18-Uhr-Prüfung) zählt der Server die Zeilen von `driver_prefs`, `wish_patterns`, `timesheet_acks`, `cash_handovers` und `driver_lang`, ohne Speicher-Bucket. Hat eine Tabelle mit mindestens 20 Zeilen seit gestern über 20 % verloren, steht das unter „Sicherungen“ und die Alarm-Handys hören einmal ruhig „Liefo: Zeilen verschwunden?“ (`ops.rowCheck`). `shift_wishes` fehlt absichtlich, weil das Aufräumen sie jeden Tag kürzt.

**D-454 Wochenrest bei offenen Schichten.** In der Fahrer-App steht an einer offenen Schicht „danach noch 2 h in dieser Woche“ oder „zu viel für diese Woche (noch 5 h)“, sobald der Rest unter 20 Stunden fällt (`room_after_min`).

**D-455 Korrekturen als CSV.** „Korrekturen als CSV“ beim abgeschlossenen Monat schreibt alle Korrekturen mit Grund (D-424) aller abgeschlossenen Monate: Monat, neu abgeschlossen am, Änderung, Grund, für das Steuerbüro.


**D-456 Disposition bestätigt mit Blick auf 60 h pro Woche.** Bestätigt die Disposition eine Schicht, rechnet der Server die Woche des Fahrers aus Tagesberichten und bestätigten Schichten. Würde sie über 60 Stunden gehen, kommt „Arbeitszeitgesetz: in dieser Woche gehen noch X h (höchstens 60 h pro Woche, im Schnitt 48 h)“; „Trotzdem bestätigen“ bleibt möglich, wie bei der Ruhezeit (D-150).

**D-457 Offene Schichten nur an Fahrer mit genug Wochenrest.** Der Push zu einer offenen Schicht (D-146, Wellen D-183) geht nur an Fahrer, deren Woche danach unter 60 Stunden bleibt. Die Wochensummen rechnet der Server aus den letzten 200 Tagesberichten und hält sie 5 Minuten im Speicher.

**D-458 Gleiche Personalnummer im Monats-Check.** Haben zwei Fahrer dieselbe Personalnummer (D-336), steht vor der DATEV-Datei „Gleiche Personalnummer: Can und Lea (17)“ als erste Auffälligkeit.

**D-459 Bargeld nicht in der App bestätigt.** Der Monats-Check (D-357) nennt Fahrer mit Bargeld im Monat, die den Betrag in der App nicht bestätigt haben (D-444).

**D-460 Zahl am App-Symbol.** Nachrichten an alle und Einzelnachrichten setzen über den Service Worker die Zahl der offenen Mitteilungen ans App-Symbol (`setAppBadge`). Auf dem iPhone geht das nur als Web-App auf dem Home-Bildschirm mit erlaubten Mitteilungen (iOS 16.4+); Android zeigt stattdessen seinen eigenen Punkt.

**D-461 Unterweisung je Fahrzeugart gilt für neue Fahrer.** Eine Unterweisung, die nur an Fahrer mit Fahrrad, E-Bike oder Auto geht (D-425, ohne Gruppe), gilt auch für Fahrer, die später mit diesem Fahrzeug dazukommen. Sie sehen sie in der App und bestätigen sie wie die anderen (`vehicle` am Eintrag).

**D-462 „Meine Unterweisungen“.** Unter „Meine Nachrichten“ listet die Fahrer-App alle Unterweisungen mit Datum und „bestätigt …“ oder „noch nicht bestätigt“.

**D-463 Erinnerung an offene Unterweisungen.** Die 18-Uhr-Prüfung erinnert Fahrer einmal per Push, wenn eine Unterweisung seit 3 Tagen offen ist. Nach 7 Tagen hören die Alarm-Handys einmal ruhig „Liefo: Unterweisung nicht bestätigt“ mit den Namen.

**D-464 „Bargeld bestätigt“ im Stundenzettel.** Die Stundenzettel-CSV hat eine letzte Spalte „Bargeld bestätigt“: „ja, 02.01.2027“, „nein“ oder leer, wenn der Fahrer im Monat kein Bargeld hatte.

**D-465 „Geprüft“ bleibt für den Monat.** Die Häkchen der DATEV-Vorschau (D-450) merkt sich der Rechner je Monat (`liefo-datev-checked`, 13 Monate). Wer die Vorschau schließt und wieder öffnet, sieht sie noch.

**D-466 Mehr geänderte Zeilen beim Zurückholen.** Die Vorschau zeigt erst 5 geänderte Zeilen, „Weitere 5 Zeilen“ blättert weiter. Der Server schickt bis zu 30.

**D-467 Zeilenzählung über 7 Tage.** Unter „Sicherungen“ zeigt eine Tabelle die Zeilen der gezählten Tabellen (D-453) der letzten 7 Tage.

**D-468 Gesprächsverlauf in der Fahrer-App.** „Meine Nachrichten“ zeigt die eigene Antwort (D-420) („Du: „Erst ab 10 Uhr““) und bei einer Rückmeldung der Disposition, worauf sie antwortet.

**D-469 Vorlagen umbenennen und löschen.** Unter „Vorlagen bearbeiten“ lassen sich Vorlagen für Nachrichten an alle und Einzelnachrichten umbenennen und löschen; Optionen und Fristen ziehen mit.

**D-470 Lange Theken-Stunden im Wochenbericht.** Der Wochenbericht (D-108) nennt am Ende die Stunden über 6 Minuten an der Theke (D-449): „Theke lang: Burgerwerk 13 Uhr 7,5 min.“

**D-471 „Zu tun“ am Alarm-Handy.** „Heute“ am Alarm-Handy (D-308) zeigt eine Zeile „Zu tun“: fehlende eAU, Monat abschließen, Sicherung prüfen, Unterweisung offen.

**D-472 Aufbewahrung überschritten.** Die Aufbewahrungsliste (D-426, D-447) markiert Listen, deren ältester Eintrag älter als die Frist ist: „älter als die Frist, Aufräumen prüfen“. Liefo löscht dabei nichts.

**D-473 Hinweis bei vielen Kind-krank-Tagen.** Ab 15 Kind-krank-Tagen im Jahr steht an der Fahrerkarte ein Hinweis. Grundlage: Kinderkrankengeld 2024 bis 2026 15 Arbeitstage je Kind und Elternteil (Alleinerziehende 30), höchstens 35 bzw. 70 (§ 45 Abs. 2a SGB V, Quelle Bundesgesundheitsministerium); ab 2027 wieder 10, falls nicht verlängert. Liefo kennt die Zahl der Kinder nicht und zählt Kalendertage, die Kasse Arbeitstage.

**D-474 Mehrfach korrigierte Fahrer.** Beim abgeschlossenen Monat nennt „Mehrfach korrigiert: Lea (11/2026, 12/2026)“ Fahrer, deren Stunden in mehr als einem Monat nachträglich geändert wurden (D-424).

**D-475 Bargeld des Vormonats am Monatsersten.** Die Erinnerung am Monatsanfang (D-152) fragt Fahrer mit Bargeld im Vormonat, die es noch nicht bestätigt haben, zusätzlich nach dem Bargeld (D-444): im selben Push wie der Stundenzettel oder als eigener „Liefo: Bargeld Dezember“.

**D-476 Weihnachten und 1. Mai mit 150 %.** Die Lohn-CSV und DATEV haben eine Spalte „Std. 150 % Weihnachten/1. Mai“: 24.12. ab 14 Uhr, 25. und 26.12. und 1.5. „Std. Feiertag“ zählt nur noch die übrigen Feiertage in Baden-Württemberg und den 31.12. ab 14 Uhr (bisher Heiligabend und Silvester ganz), Sonntagsstunden nur, wo kein Feiertagssatz gilt (§ 3b Abs. 1 EStG). Die Sätze legt weiter die Lohnabrechnung fest.

**D-477 Mindestlohn im Monats-Check.** Der Monats-Check (D-357) nennt Fahrer, deren Verdienst ohne Trinkgeld und Zuschläge je Arbeitsstunde (gefahren minus Pausen, ab 1 h) unter dem Mindestlohn des Monats liegt: 12,82 € 2025, 13,90 € 2026, 14,60 € ab 01.01.2027 (`minWageCents`).

**D-478 Minijob-Grenze 2027.** Unter „Verdienstgrenzen“ (D-133) steht im Dezember, dass ab 01.01. 633 € gelten (vorher 603 €; die Grenze folgt dem Mindestlohn, § 8 Abs. 1a SGB IV). Ab Januar hebt „Auf 633,00 € anheben“ alle Fahrer mit der alten Grenze an. Im Dezember bleibt die alte Grenze, weil sie für den Dezember gilt (`minijobCap`).

**D-479 Tausch prüft 60 h.** Wer eine angebotene Schicht übernehmen will (D-130) und damit in der Woche über das käme, was das Gesetz lässt (D-437), bekommt 409 `law` mit dem Wochenrest, wie beim Übernehmen offener Schichten.

**D-480 Wunsch über 60 h.** Trägt ein Fahrer einen Wunsch ein, der länger ist als sein Wochenrest, bleibt der Wunsch stehen; die App sagt „Eingetragen – in dieser Woche gehen für dich aber nur noch 5 h (höchstens 60 h).“ (`wish_room_min`).

**D-481 Ruhezeit beim Ausschreiben.** Der Push zu einer offenen Schicht geht nicht an Fahrer, deren bestätigte Schicht am Tag davor oder danach weniger als die Ruhezeit des Gesetzes lässt (11 h, bei Einstellung 10 h, D-318). Gleiche Prüfung wie beim Übernehmen (D-298).

**D-482 Unterweisung unter „Meine Unterweisungen“ bestätigen.** Offene Unterweisungen haben dort „Gelesen und verstanden“, wie oben in der App (D-439).

**D-483 Unterweisung an eine Gruppe gilt für Neue in der Gruppe.** Eine wichtige Nachricht an eine gespeicherte Gruppe (D-402) merkt sich die Gruppe. Wer später in die Gruppe kommt, sieht sie im ersten Jahr und bestätigt sie; die Fahrerkarte zählt sie mit.

**D-484 Nachweis der Unterweisungen drucken.** „Nachweis drucken“ in der Fahrerkarte druckt seine Unterweisungen mit Sendedatum, Bestätigung in der App oder „offen“ und Zeilen zum Unterschreiben (`InstructionPrint`).

**D-485 Bargeld zweimal erinnern.** Ist das Bargeld des Vormonats am 4. bis 7. noch nicht bestätigt (D-444), schickt die 18-Uhr-Prüfung einmal „Liefo: Bargeld Dezember noch offen“ (`ops.cashNudge`). Ab dem 8. steht es unter „Zu tun“ am Alarm-Handy (D-471).

**D-486 Bargeld-Differenzen im Monats-Check.** „Bargeld offen“ nennt die Tage („Lea 5,00 € (24.12.)“). Neu: „Bargeld seit der Bestätigung geändert“, wenn sich kassiert oder abgegeben nach der Bestätigung des Fahrers geändert hat.

**D-487 Jetzt aufräumen.** Steht bei den Löschfristen „älter als die Frist“ (D-472), räumt „Jetzt aufräumen“ die Listen im Betriebszustand nach ihren Fristen (Einzelnachrichten 30 Tage, Nachrichten an alle 30 Tage oder 3 Jahre, Datenschutz-Protokoll 3 Jahre, Bargeld-Bestätigungen 13 Monate) und löscht Sicherungen über die letzten 4 hinaus (`/console/retention-clean`).

**D-488 Wochenbericht mit Unterweisungen und Bargeld.** Der Wochenbericht nennt offene Unterweisungen mit der Zahl der Fahrer und Fahrer, die das Bargeld des Vormonats nicht bestätigt haben.

**D-489 DATEV „geprüft“ für alle Konsolen.** Die Häkchen der DATEV-Vorschau (D-450, D-465) gehen zusätzlich an den Server (`/console/datev-checked`, `ops.datevChecked`, 13 Monate) und kommen mit dem Schichtplan zu jeder Konsole.

**D-490 Urlaub nach Gesetz.** Die Fahrerkarte zeigt den gesetzlichen Mindesturlaub für seine Tage pro Woche der letzten 8 Wochen: 24 Werktage bei 6 Tagen, also 24 ÷ 6 × Tage (§ 3 BUrlG), auf halbe Tage gerundet (`work_days`, `vacationDays`). Urlaub aus dem Vertrag kennt Liefo nicht.

**D-491 „Zu tun“ am Alarm-Handy mit Knöpfen.** Bei „Sicherung prüfen“ legt „Jetzt sichern“ eine Sicherung an und liest sie (`/alarm/today-backup`, nur mit dem Endpoint eines gekoppelten Alarm-Handys). „In der Konsole erledigen“ öffnet die Konsole.

**D-492 Kinder für das Kinderkrankengeld.** Hat ein Fahrer Kind-krank-Tage, kann die Disposition in seiner Karte die Zahl der Kinder und „alleinerziehend“ eintragen. Die Grenze (D-473) gilt dann genau: 15 Tage je Kind, höchstens 35, alleinerziehend 30 und 70 (2024 bis 2026; sonst 10/25 und 20/50). Gespeichert wird nur das (`ops.childInfo`), in der DSGVO-Auskunft enthalten und beim Löschen entfernt.

**D-493 Lange Thekenzeiten am Tablet.** Das Tablet zeigt einmal je Woche die Stunden der letzten 7 Tage über 6 Minuten Wartezeit (D-429), bis die Küche „Gesehen“ tippt (`liefo-tablet-slow-week`).

**D-494 Krank im Stundenzettel.** Die Stundenzettel-CSV hat die Spalten „krank (Tage)“ und „Kind krank (Tage)“ mit den Tagen abgesagter Schichten („28.12.“).

**D-495 Gründe der Korrekturen.** Beim abgeschlossenen Monat steht „Gründe: Tag nachgetragen 2×, Bericht nachgetragen 1×“ über alle abgeschlossenen Monate (`correctionReasons`).

**D-496 Aufstockung auf Mindestlohn.** Liegt ein Fahrer unter dem Mindestlohn des Monats (D-477), nennt der Monats-Check den Betrag: „Aufstockung auf Mindestlohn: Can 1,70 €“ (Mindestlohn × Arbeitsstunden minus Verdienst ohne Trinkgeld; Zuschläge zählen nicht). Die Lohn-CSV je Monat und DATEV haben dafür die Spalte „Aufstockung Mindestlohn EUR“ (Betrag, BS 2); in der CSV je Tag bleibt sie leer (`topupCents`).

**D-497 Tarif-Check zum Jahreswechsel.** Im November und Dezember steht unter den Tagesberichten, welche Fahrer mit dem App-Tarif (D-63) im Monat unter dem Mindestlohn des neuen Jahres lagen (ohne Trinkgeld, je Arbeitsstunde; 14,60 € ab 01.01.2027), mit dem Hinweis, Tarif oder Stundenlohn anzupassen (`tariffCheck`).

**D-498 Arbeitszeitnachweis.** „Arbeitszeitnachweis (2 Jahre)“ lädt je Fahrer und Tag Beginn, Ende, Pause, Arbeitszeit und „über 8 Std.“ der letzten zwei Jahre als CSV, für eine Prüfung (§ 16 Abs. 2 ArbZG). Die Tagesberichte bleiben ohnehin (D-426); der Abruf steht im Datenschutz-Protokoll (`/console/worktime`, `workTimeRows`).

**D-499 Urlaub eintragen.** In der Fahrerkarte trägt die Disposition Urlaub von–bis ein (`/console/leave`, `ops.leave`, dieses und letztes Jahr). Die Karte zeigt „eingetragen 1,5 von 10 Tagen“: Montag bis Samstag ohne Feiertage, umgerechnet auf seine Tage pro Woche (D-490), auf halbe Tage (`leaveTaken`).

**D-500 DATEV ohne Lohnart.** Die DATEV-Vorschau nennt Spalten mit Werten im Monat, aber ohne Lohnart, mit ihrer Summe: „Ohne Lohnart, nicht in der Datei: Std. 150 % Weihnachten/1. Mai 4,50 Std.“ (`datevUncoded`).

**D-501 Vorschlag nach Gesetz.** Der Vorschlag (D-137) hält mindestens die Grenzen des Gesetzes ein, auch wenn die Disposition keine eigenen eingestellt hat: höchstens 10 h je Schicht, mindestens die Ruhezeit (D-318), höchstens 60 h in der Woche. Wer darüber käme, steht unter „Damit über 60 h in der Woche, nicht vorgeschlagen“ (`week_law`, `overLaw`).

**D-502 Neue Gruppenmitglieder bekommen offene Unterweisungen sofort.** Kommt ein Fahrer in eine Gruppe mit offener Unterweisung (D-483), bekommt er sie gleich per Push, nicht erst nach 3 Tagen (D-463).

**D-503 Bargeld „stimmt nicht“.** Unter „Mein Monat“ kann der Fahrer statt „Bargeld stimmt“ auch „Stimmt nicht“ mit einem kurzen Grund senden (`disputed`). Der Monats-Check nennt „Bargeld vom Fahrer bestritten: Lea („…“)“, der Stundenzettel schreibt „bestritten“.

**D-504 Minijob im Jahr.** Unter „Verdienstgrenzen“ steht für Fahrer mit Minijob-Grenze die Summe des Jahres gegen 12 × Monatsgrenze (7.236 € 2026, 7.596 € 2027), aus den Tagesberichten und abgeschlossenen Monaten (inkl. Trinkgeld, wie Liefo sie summiert; `yearPay`).

**D-505 Automatisch aufräumen.** Unter den Löschfristen schaltet „Jeden Montag um 18 Uhr nach diesen Fristen aufräumen“ das Aufräumen von D-487 wöchentlich ein (`/console/retention-auto`, `ops.retentionAuto`).

**D-506 Bescheinigung bei Kind krank.** In der Fahrerkarte steht bei Kind-krank-Meldungen „ärztliche Bescheinigung liegt vor“ zum Abhaken, wie die eAU (D-359). Für das Kinderkrankengeld braucht der Fahrer sie bei seiner Kasse; die Disposition hält fest, dass sie vorliegt (`child_cert`).

**D-507 Erstunterweisung.** „Erstunterweisung senden …“ in der Fahrerkarte schickt die wichtigen Vorlagen (D-451) auf einmal nur an diesen Fahrer, jede zum Bestätigen. Die Nachricht an alle bleibt unverändert (`/console/first-instruction`).

**D-508 Wünsche über 60 h im Plan.** Ein Wunsch, mit dem die Woche über 60 Stunden käme, steht im Schichtplan mit „über 60 h/Woche“ (`overWeekLaw`).

**D-509 Alle Nachweise drucken.** „Nachweise aller Fahrer drucken“ bei den Bestätigungen druckt je Fahrer eine Seite wie D-484.

**D-510 Zuschlagssätze im Plan.** Wunschzeilen an 24.12. und 31.12. zeigen „150 % ab 14 Uhr“ bzw. „125 % ab 14 Uhr“, an 25./26.12. und 1.5. „150 %“, an anderen Feiertagen „125 %“ (D-476, `bonusRateNote`).

**D-511 Mindestlohn im Wochenbericht.** Der Wochenbericht nennt Fahrer, deren Verdienst ohne Trinkgeld in den letzten 7 Tagen unter dem Mindestlohn lag (`underMinWage`).

**D-512 „Mein Urlaub“.** Unter „Mein Monat“ sieht der Fahrer seinen gesetzlichen Mindesturlaub, den eingetragenen Urlaub und den Rest.

**D-513 eAU am Alarm-Handy abhaken.** Überfällige eAUs (D-381) stehen am Alarm-Handy unter „Zu tun“ mit „eAU Ida (08.12.–11.12.) abgerufen“ (`/alarm/today-eau`, `eau_open`).

**D-514 Bargeld-Tage in der App.** Unter „Mein Monat“ stehen die Tage mit Bargeld, kassiert und abgegeben.

**D-515 Wer hat „geprüft“ abgehakt.** Die DATEV-Vorschau zeigt „„Geprüft“ zuletzt geändert: Edge · Mac, 27.12., 09:10“ mit dem Namen der Konsole (`ops.datevCheckedBy`).

**D-516 Hinweis auf Resturlaub.** Gesetzlicher Urlaub verfällt nach der Rechtsprechung des BAG nur, wenn der Arbeitgeber rechtzeitig auf den Rest und den Verfall hingewiesen hat. „Hinweis auf Resturlaub senden“ (Karte „Jahreswechsel“ und Fahrerkarte) schickt jedem mit Rest eine Nachricht mit Tagen, Frist 31.12. und Übertrag nur bis 31.03.; wann geschickt und gelesen, steht in Karte und Fahrerkarte (`/console/leave-notice`, `ops.leaveNotice`, `leave_notice`).

**D-517 Urlaubsantrag aus der App.** Unter „Mein Monat“ beantragt der Fahrer Urlaub (von–bis, Notiz) und kann einen offenen Antrag zurückziehen; die Alarm-Handys hören davon (ruhig). Im Schichtplan stehen offene Anträge mit „Genehmigen“ / „Ablehnen“ und optionaler Antwort; genehmigt wird der Urlaub eingetragen, der Fahrer bekommt einen Push (`/driver/leave-request`, `/console/leave-answer`, `ops.leaveRequests`).

**D-518 Urlaub sperrt die Planung.** Eingetragener Urlaub zählt beim Fragen, Ausschreiben, Einspringen, Nachrücken und in der Standardwoche wie eine Abwesenheit (`absencesWithLeave`, `leaveAbsences`); der Vorschlag lässt Fahrer im Urlaub weg („Urlaub eingetragen, nicht vorgeschlagen“), ein Wunsch an einem Urlaubstag steht mit „Urlaub“ im Plan, „Bestätigen“ fragt nach (409 `law`, mit „Trotzdem bestätigen“).

**D-519 Krank im Urlaub.** Tage einer eigenen Krankmeldung mit abgerufener eAU zählen nicht als Urlaub (§ 9 BUrlG: nur ärztlich nachgewiesene Tage); Fahrerkarte und App nennen sie „zurückgebucht“ (`certifiedSickDays`, `leaveYear().sick_back`). Kind krank zählt nicht.

**D-520 Übertrag bis 31.03.** Von Dezember bis März trägt die Fahrerkarte übertragene Tage ein (`/console/leave-carry`, `ops.leaveCarry`, in halben Tagen bis 30). Im neuen Jahr wird Urlaub bis 31.03. zuerst vom Übertrag genommen, der Rest verfällt danach (§ 7 Abs. 3 BUrlG; `leaveYear` mit `carry_left`, `carry_lapsed`).

**D-521 Arbeitszeit nicht aufgezeichnet.** Bestätigte Schichten im Tagesbericht ohne Stunden (nicht abgesagt, nicht „nicht erschienen“, nicht krank) stehen mit Frist (7. Tag danach, § 17 Abs. 1 MiLoG) im Schichtplan und im Monats-Check; 5 Tage danach hören die Alarm-Handys einmal je Fahrer und Tag (`recordGaps`, `record_gaps`, `recordGapAlarm`, `ops.recordGapAlarmed`).

**D-522 Garantielohn ab einem Monat.** Der Tarif der App (je Bestellung und km) steckt in der unveränderten Engine. Statt ihn zu ändern, trägt die Disposition unter „Lohnabrechnung“ einen Stundenlohn ab einem Monat ein, der über dem Mindestlohn liegt; die Spalte „Aufstockung“ stockt dann darauf auf, der Tarif-Check rechnet mit ihm (`/console/wage-floor`, `ops.wageFloor`, `wageFloor`, `TimesheetDay.floorCents`).

**D-523 Bargeld-Einwand beantworten.** Im Schichtplan stehen „stimmt nicht“-Meldungen (D-503) mit „Korrigiert“ (der Fahrer bestätigt neu) oder „Bleibt so“ (mit Begründung); der Fahrer bekommt Push und sieht die Antwort unter „Mein Monat“. Der Monats-Check nennt korrigierte ohne neue Bestätigung (`/console/cash-dispute`, `cashAcks[…].resolved`).

**D-524 Minijob-Jahr beim Bestätigen.** Beim Bestätigen warnt der Plan, wenn ein Fahrer mit Minijob-Grenze mit der Schicht im Jahr über 12 × Grenze käme, wie bei der Monatsgrenze (`yearOverCap`).

**D-525 Minijob-Jahr ohne Trinkgeld.** Trinkgeld der Kunden ist steuerfrei und zählt nicht zum Verdienst für die Minijob-Grenze. Die Jahressumme rechnet deshalb ohne Trinkgeld; „Trinkgeld mitzählen“ schaltet das vorsichtige Rechnen je Computer ein (localStorage `liefo-minijob-tips`, `earnings[…].tips`, `yearPay(…, { tips })`). Abgeschlossene Monate außerhalb der 60 Tage zählen ganz.

**D-526 Unterweisung vor der ersten Schicht.** Hat ein Fahrer noch nie gefahren (120 Tage Tagesberichte) und offene wichtige Unterweisungen, fragt „Bestätigen“ nach („… vor der ersten Schicht noch nicht bestätigt“; `firstShiftInstructions`).

**D-527 Urlaub in der Lohn-CSV.** Die Monats-CSV hat „Urlaubstage“ (an seine Tage pro Woche angepasst) und „Urlaubsentgelt EUR“ (Verdienst ohne Trinkgeld je gefahrenem Tag der 13 Wochen davor, soweit die geladenen Berichte reichen; § 11 BUrlG) (`leaveForMonth`). Nicht in DATEV.

**D-528 Lohnart in der DATEV-Vorschau.** Bei „Ohne Lohnart“ steht je Spalte ein Feld für die Nummer; „Lohnarten speichern“ übernimmt sie in die Spalten-Einstellung und prüft neu.

**D-529 „Meine Arbeitszeiten“.** Unter „Mein Monat“ lädt der Fahrer seine Arbeitszeiten der letzten 2 Jahre als CSV (`/driver/worktime`, Datenschutz-Protokoll „self_export“).

**D-530 Aufstockung in „Mein Monat“.** Der Fahrer sieht „Aufstockung auf Mindestlohn“ wie die Spalte der Lohn-CSV, auch auf einen Garantielohn (`topup_cents`, `topupFor`).

**D-531 Zuschlagstage.** Im Schichtplan listet „Zuschlagstage“ die Tage mit Satz nach § 3b EStG für dieses und nächstes Jahr (`bonusCalendar`).

**D-532 Karte „Jahreswechsel“.** Im Dezember und bis 15. Januar: Resturlaub mit Hinweis-Stand, Minijob-Jahr ohne Trinkgeld, Mindestlohn und Minijob-Grenze des neuen Jahres, Dezember abschließen, Sicherung.

**D-533 Aufräumen im Wochenbericht.** Was das Aufräumen am Montag entfernt hat, steht im Wochenbericht („Aufgeräumt Mo., 14.12.: Einzelnachrichten 1.“; `ops.retentionAutoLast`).

**D-534 Ruhezeit in der App.** Hat der Fahrer heute eine Schicht, nach der die Ruhezeit in den nächsten Morgen nach 6 Uhr reicht, zeigt die App „frühestens wieder Mi., 09.12. ab 10:00“ (`law_rest_until`, § 5 ArbZG mit der eingestellten Ruhezeit).

**D-535 Kind-krank-Tage in der Lohn-CSV.** Spalte „Kind krank Tage“ neben den Stunden (D-419), für das Kinderkrankengeld der Kasse.

**D-536 Arbeitszeit nachtragen.** In der Liste „Arbeitszeit nicht aufgezeichnet“ (D-521) trägt die Disposition Beginn, Ende und Pause ein. Die Function schreibt eine Zeile in den Tagesbericht (`manual: { at, by }`, Verdienst 0, die Lohn-CSV stockt auf den Mindestlohn auf) und vermerkt es im Datenschutz-Protokoll (`/console/record-fix`, `record_fix`). Nur für geplante Schichten der letzten 31 Tage ohne Stunden.

**D-537 Urlaubsantrag neben anderen.** Ein offener Antrag nennt, wer im Zeitraum schon Urlaub hat und wie viele bestätigte Schichten des Fahrers darin liegen.

**D-538 Urlaubsanträge am Alarm-Handy.** „Heute“ am Alarm-Handy listet offene Anträge mit „Genehmigen“ / „Ablehnen“ (`/alarm/today-leave`, `leave_open`, gemeinsamer Weg `answerLeave` mit der Konsole). Knöpfe im Push brauchen `alarm_actions` (Migration), deshalb auf der Seite.

**D-539 Teilurlaub im Eintrittsjahr.** Eintritt und Austritt je Fahrer in der Fahrerkarte (`/console/employment`, `ops.employment`). Im Jahr des Eintritts gibt es den vollen gesetzlichen Urlaub nur bei Eintritt bis 1. Juli (Wartezeit § 4 BUrlG erfüllt), sonst 1/12 je vollem Monat (§ 5 Abs. 1 a); halbe Tage und mehr werden aufgerundet (§ 5 Abs. 2) (`leaveEntitlement`, `fullMonths`).

**D-540 Urlaubsabgeltung beim Austritt.** Austritt bis 30. Juni: 1/12 je vollem Monat (§ 5 Abs. 1 c), danach voller Urlaub. Der Rest am Austrittstag steht in der Fahrerkarte, im Monats-Check und in der Spalte „Urlaubsabgeltung EUR“ (Tage × Verdienst ohne Trinkgeld je Arbeitstag der 13 Wochen davor; § 7 Abs. 4 BUrlG; `leaveYear().payout`, `payoutFor`, `payPerDay`).

**D-541 Feiertag frei (§ 2 EFZG).** Spalte „Feiertag frei Std. (EFZG)“: an einem Feiertag im Monat ohne Arbeit die durchschnittlichen Stunden desselben Wochentags, wenn der Fahrer an mindestens 3 der 4 Wochen davor gearbeitet hat (`holidayOffHours`). Ein Vorschlag für die Lohnabrechnung, keine Abrechnung.

**D-542 Hinweis auf Resturlaub von selbst.** Schalter im Urlaubskalender: am 1. Oktober und 1. Dezember (in der 18-Uhr-Prüfung, einmal je Monat) bekommen alle mit Resturlaub den Hinweis von D-516 (`/console/leave-notice-auto`, `ops.leaveNoticeAuto`, `leaveNoticeAutoDone`, `sendLeaveNotices`).

**D-543 Hinweis als Nachweis.** „Hinweise auf Resturlaub als Nachweis drucken“ (Karte „Jahreswechsel“): je Fahrer der Text, gesendet und gelesen, mit Unterschriftszeile (`LeaveNoticePrint`, `leave_notice[…].text`).

**D-544 Krank im Urlaub in der App.** Liegt heute im eingetragenen Urlaub, weist die Krankmeldung darauf hin, dass mit eAU die Tage zurückkommen; die Alarm-Handys lesen „Krankmeldung im Urlaub“ (`leave_soon` in `/driver/wishes`, `in_leave`).

**D-545 Urlaubskalender.** Monatsraster im Schichtplan: U = eingetragen, ? = beantragt, mit Monat vor und zurück (`LeaveCalendar`).

**D-546 Bargeld-Einwand am Alarm-Handy.** „Zu tun“ nennt unbeantwortete Einwände („Bargeld bestritten: … – in der Konsole beantworten“; `alarmTodo(…, disputed)`).

**D-547 Garantielohn je Fahrer.** Ein Garantielohn kann für einen Fahrer gelten; es zählt der höhere von seinem und dem für alle (`wageFloor[].driverId`, `wageFloor(month, floors, driverId)`).

**D-548 Minijob-Hochrechnung.** In „Grenzen“ steht, bei welchem Monat ein Minijob mit dem Verdienst der letzten 60 Tage die Jahresgrenze überschreiten würde (`minijobForecast`).

**D-549 Ruhezeit im Bestätigungs-Push.** Endet eine bestätigte Schicht so spät, dass die Ruhezeit in den nächsten Morgen nach 6 Uhr reicht, nennt der Push „Ruhezeit: … frühestens ab …“ (`restAfter`).

**D-550 Zuschläge zeigen.** Schalter unter „Zuschlagstage“: „Wir zahlen diese Zuschläge“. Dann zeigt die App die Tage der nächsten 14 Tage mit Satz, der Aushang die der Woche (`/console/show-rates`, `ops.showRates`, `rates`, `rateNote`). Aus, weil § 3b nur die steuerfreien Höchstsätze nennt.

**D-551 Kind krank in „Mein Monat“.** Der Fahrer sieht seine Kinderkrankentage des Jahres gegen die Tage der Kasse (`child_sick`, `childSickLimitFor` wie `childSickLimit`).

**D-552 Arbeitszeitnachweis je Fahrer drucken.** In der Fahrerkarte einen Monat wählen und drucken, mit Summe und Unterschriftszeilen (`/console/worktime` mit `driver_id`, `WorktimePrint`).

**D-553 Lohnart doppelt.** Unter „Lohnarten“ und vor DATEV warnt Liefo, wenn eine Nummer zwei Spalten hat (`duplicateCodes`).

**D-554 Jahressicherung.** Am 31.12. ab 18 Uhr (bis 06.01. nachgeholt) legt die 18-Uhr-Prüfung eine Sicherung `liefo-jahr-<Jahr>-….json` an, die das wöchentliche Aufräumen nicht löscht; die letzten 10 bleiben; „Jahressicherung jetzt“ unter „Sicherungen“ (`yearBackup`, `isYearBackupName`, `/console/backup-year`, `year_backups`).

**D-555 Aufstockung im Wochenbericht.** Der Wochenbericht schätzt die Aufstockung der 7 Tage je Fahrer (`topupWeek`).

**D-556 Zugang endet mit dem Austritt.** Ab dem Tag nach dem Austritt (D-540) antwortet jede Fahrer-Route mit 401 `employment_ended`, die PIN meldet nichts mehr an, ein Austritt in der Vergangenheit meldet die Handys sofort ab (`driver_sessions`). Austritte zählen als Abwesenheit (`exitAbsences`): keine Anfragen, Ausschreibungen und Vorschläge mehr. Bestätigte Schichten nach dem Austritt stehen in der Fahrerkarte (`after_exit`). Die Austrittstage liest die Function höchstens einmal je Minute und Worker (`exitedBefore`).

**D-557 Urlaub nach Zeitabschnitten.** Ändern sich die Arbeitstage pro Woche im Jahr, trägt die Disposition sie mit Datum ein („Arbeitstage pro Woche ab …“, `/console/work-days`, `ops.workDays`). Der Anspruch wird je Abschnitt nach § 3 BUrlG gerechnet und nach Dauer gewichtet, ein Urlaubstag kostet so viel, wie an seinem Tag gilt (`leaveEntitlementSegs`, `perWeekOn`, `leaveTaken(…, perWeekOf)`). Ohne Eintrag bleibt es bei den gemessenen Tagen (D-490).

**D-558 Urlaubsgrenzen.** Im Urlaubskalender: höchstens n gleichzeitig im Urlaub und Sperren mit Grund (`/console/leave-rules`, `ops.leaveRules`). Ein Antrag dagegen geht trotzdem, die App zeigt die Sperre vorher und den Treffer danach (`warn`); Genehmigen braucht in der Konsole und am Alarm-Handy ein zweites Ja (409 `leave_rule`, `force`). `leaveRuleHits`, `leaveRuleText`, im Browser `leaveRuleNote`.

**D-559 Arbeitszeit selbst nachtragen.** Fehlt für eine geplante Schicht die Arbeitszeit (D-521), trägt der Fahrer in „Mein Monat“ Beginn, Ende und Pause ein (`/driver/record-request`, `ops.recordRequests`). Die Disposition übernimmt oder lehnt mit Grund ab (`/console/record-answer`), der Fahrer bekommt einen Push.

**D-560 Nachträge sieht der Fahrer.** Trägt die Disposition Arbeitszeit nach (D-536), kommt ein Push mit den Zeiten; in „Mein Monat“ steht sie mit „Stimmt nicht“ (`/driver/record-dispute`). Die Disposition korrigiert (ein Eintrag von Hand darf überschrieben werden) oder antwortet „Bleibt so“ (`/console/record-dispute`, `recordDisputes`). Gemeinsamer Weg `fixRecord()` für Konsole, Alarm-Handy und Antrag.

**D-561 Resturlaub im Antrag.** Die App zeigt vor dem Senden, was der Antrag kostet und was danach übrig ist (abzüglich offener Anträge, `pending`); jeder Antrag trägt seine Tage (`leaveDaysFor`, im Browser `leaveCost`), auch in der Konsole („danach übrig“).

**D-562 Übertrag-Erinnerung am 1. März.** Mit dem Schalter „Hinweis auf Resturlaub selbst senden“ (D-542) bekommt am 1. März jeder mit übertragenem Urlaub eine Nachricht, dass er am 31.03. verfällt (§ 7 Abs. 3 BUrlG; `carryNoticeRun`, `ops.carryNoticeYear`). Der Urlaubskalender zeigt den Übertrag von Januar bis März.

**D-563 Monatsnachweis in der App.** Beim ersten Abschließen eines Monats (D-379) bekommen die Fahrer des Monats einen Push „Dein Arbeitszeitnachweis“; in „Mein Monat“ steht dann „Arbeitszeitnachweis des Monats drucken“ (`proof`, `ops.monthProofSent`, `WorktimePrint` in eigener Datei).

**D-564 Austritts-Checkliste.** „Ein- und Austritt prüfen“ in der Fahrerkarte: Schichten nach dem Austritt, Abgeltung, Bargeld, Stundenzettel, Monatsabschluss, Sperre der App, Löschen der Daten (`/console/driver-check`).

**D-565 Eintritts-Checkliste.** Dieselbe Liste für den Eintritt: Eintrittstag, Personalnummer, Unterweisungen, Fahrzeug, Handy mit Push, erste Schicht, Monatsgrenze.

**D-566 Garantielohn unter Mindestlohn.** Ein Garantielohn (D-522), den der Mindestlohn ab einem Monat einholt, ist rot markiert („ab 01/2027 nicht über dem Mindestlohn 14,60 €“, `wageFloorLow`).

**D-567 Urlaub im Wochenbericht.** Der Wochenbericht nennt den Urlaub der nächsten 7 Tage und Tage, an denen so viele gleichzeitig weg sind wie die Grenze (ohne Grenze ab 2).

**D-568 Kinderkrankentage beim Melden.** Mit dem Haken „Kind krank“ zeigt die App die bisherigen Tage gegen die der Krankenkasse (§ 45 SGB V, `child_sick` in den Wünschen); darüber hören Fahrer und Alarm-Handy davon (`child_over`).

**D-569 Jahreskonto je Fahrer.** In der Fahrerkarte druckt „Jahreskonto“ je Monat Tage, Stunden, Arbeitszeit, Verdienst, Trinkgeld, Aufstockung, Krank, Kind krank und Urlaub (`/console/year-account`, `YearAccountPrint`, Datenschutz-Log).

**D-570 Lücken am Alarm-Handy nachtragen.** „Heute“ am Alarm-Handy listet Schichten der letzten 7 Tage ohne Arbeitszeit mit Beginn, Ende und Pause (`/alarm/today-record`, `record_gaps`).

**D-571 Halbe Urlaubstage.** Ein Tag kann halb sein, in der Fahrerkarte und im Antrag (`half`); er kostet einen halben Urlaubstag, unabhängig von den Tagen pro Woche, und hält den Fahrer nicht von Anfragen ab. Kalender „½“, Lohn-CSV halber Tag.

**D-572 Urlaubskalender als Aushang.** „Als Aushang drucken“ im Urlaubskalender: der Monat mit Vornamen, U, ½, ? und den Sperren (`LeaveCalendarPrint`).

**D-573 Jahressicherung prüfen.** Die Jahressicherung (D-554) wird gleich nach dem Anlegen gelesen und mit dem Geschriebenen verglichen (`ops.yearBackupCheck`); nicht lesbar meldet das Alarm-Handy. Unter „Sicherungen“ und im Wochenbericht steht das Ergebnis.

**D-574 Lohnbüro-Paket.** „Lohnbüro-Paket (ZIP)“ lädt Lohn-CSV, Stundenzettel, Arbeitszeiten und mit Berater- und Mandanten-Nr. die DATEV-Datei des Monats in einer ZIP-Datei (`ui/zip.ts` ohne Komprimierung, ohne neue Abhängigkeit).

**D-575 Urlaubsanträge im Push.** Ein Antrag innerhalb der Urlaubsregeln kommt mit „Genehmigen“ und „Ablehnen“ im Alarm-Push (`alarm_actions` Arten `leave_ok`, `leave_no`, in der offenen Migration ergänzt). Bis zur Migration bleiben Seite und Konsole.

**D-576 Offenes zur Arbeitszeit oben.** „Heute zu tun“ in der Konsole und „Heute“ am Alarm-Handy nennen mit Namen: Arbeitszeit vom Fahrer zu übernehmen, Einwände, Schichten nach dem Austritt, Urlaubsanträge gegen die Regeln (`workTodo`, `work_todo` in `/console/setup`, `workTodoLines`).

**D-577 Lücke am 5. Tag beim Fahrer.** Fehlt zu einer geplanten Schicht nach 5 Tagen noch die Arbeitszeit, bekommt der Fahrer beim 18-Uhr-Check einmal einen Push „Arbeitszeit fehlt“ mit der Frist (7. Tag, § 17 MiLoG), außer er hat schon selbst etwas eingetragen (`gapReminders`, `ops.gapReminded`).

**D-578 Erworbener Urlaub bleibt beim Wechsel.** Ändern sich die Arbeitstage pro Woche, zeigt die Fahrerkarte je Wechsel, was bis dahin erworben, genommen und übrig ist; der Rest bleibt als Tage erhalten und wird nicht umgerechnet (EuGH C-415/12, BAG 9 AZR 53/14; `leaveSwitches`, `switches` im Urlaubsjahr).

**D-579 Schichten im Urlaub ausschreiben.** Liegen in einem genehmigten Urlaub bestätigte Schichten, nennt die Konsole sie gleich beim Genehmigen; „Schichten im Urlaub ausschreiben“ sagt sie ab, gibt sie an die Warteliste oder schreibt sie aus, der Fahrer bekommt einen Push (`shifts_in_leave`, `/console/leave-cover`, Grund „Neu ausgeschrieben: Urlaub“).

**D-580 Ersatzruhetag.** Wer an einem Sonntag gearbeitet hat und in den zwei Wochen um ihn keinen freien Werktag hat (an einem Feiertag acht Wochen), steht oben im Schichtplan und im Wochenbericht (§ 11 Abs. 3 ArbZG; `replacementRestGaps`, `replacement_rest`).

**D-581 Zeitkonto.** In der Fahrerkarte vereinbarte Stunden pro Woche ab einem Tag; daraus ein Soll je Werktag (Woche durch 6), gegen gearbeitet, Urlaub und Krankheit zählen als gearbeitet. Der Fahrer sieht sein Konto in „Mein Monat“ (`/console/contract-hours`, `timeAccount`, `account` in `/driver/month`).

**D-582 Urlaubsrunde.** Die Konsole startet eine Runde fürs nächste Jahr mit „Wünsche bis“; alle Fahrer bekommen einen Push, Anträge darin kommen ohne einzelnen Alarm. „Alle innerhalb der Regeln genehmigen“ genehmigt in der Reihenfolge der Anträge, was die Urlaubsregeln zulassen; der Rest bleibt offen mit Grund (`/console/leave-round`, `/console/leave-answer-all`, `round` am Antrag).

**D-583 Halber Tag vormittags oder nachmittags.** Ein halber Urlaubstag kann vormittags (bis 13 Uhr) oder nachmittags (ab 13 Uhr) sein; die andere Hälfte bleibt planbar, eine Schicht in der freien Hälfte wird mit dem Grund abgelehnt (`half: 'am' | 'pm'`, `onLeave`, `HALF_SPLIT_MIN`).

**D-584 Nachtarbeit.** „Sonntage und lange Wochen“ zählt Tage mit mehr als 2 Stunden zwischen 23 und 6 Uhr; ab 48 im Jahr ist der Fahrer Nachtarbeitnehmer mit Anspruch auf eine arbeitsmedizinische Untersuchung (§ 2 Abs. 4 und 5, § 6 Abs. 3 ArbZG; `isNightShift`, `night_days`).

**D-585 Probezeit und Befristung.** Ende der Probezeit und eines befristeten Vertrags in der Fahrerkarte; vier Wochen vorher hört das Alarm-Handy davon, einmal (`probation`, `contractEnd`, `employmentReminders`).

**D-586 Löschen nach dem Austritt.** Die Austritts-Liste nennt die Fristen: App-Daten nach 3 Monaten löschen, Arbeitszeiten 2 Jahre (§ 17 MiLoG), Lohnunterlagen bis zum Ende des 6. Jahres nach der letzten Lohnzahlung (§ 41 EStG); am Tag der App-Daten erinnert das Alarm-Handy (`exitRetention`).

**D-587 Willkommen.** In den ersten 30 Tagen nach dem Eintritt zeigt die App einmal eine Willkommenskarte mit der ersten Schicht, offenen Unterweisungen und wie die App geht (`welcome`, `/driver/welcome-done`).

**D-588 Jahreskonten aller Fahrer.** „Jahreskonten (CSV)“ bei den Tagesberichten: je Fahrer und Monat Tage, Stunden, Verdienst, Krank und Urlaub für den Jahresabschluss im Lohnbüro (`/console/year-accounts`, `yearAccountsCsv`, Datenschutz-Log).

**D-589 Lohnbüro-Paket mit Beipackzettel.** Das ZIP (D-574) enthält `liesmich.txt` mit Monat, Zeit, Browser und Inhalt je Datei; das Erstellen steht im Datenschutz-Protokoll (`payrollReadme`, `/console/payroll-handover`).

**D-590 Arbeitszeit vom Fahrer im Alarm-Push.** Trägt ein Fahrer seine Arbeitszeit selbst ein (D-559), kommt sie mit „Übernehmen“ und „Nicht übernehmen“ im Alarm-Push (`alarm_actions` Arten `record_ok`, `record_no`, in der offenen Migration ergänzt).

**D-591 Urlaub im Kalender.** Das Kalender-Abo des Fahrers (D-153) enthält seinen Urlaub als ganztägige Termine; die Konsole erzeugt ein Abo mit dem Urlaub aller (Vornamen) und den geschlossenen Tagen der Restaurants (`feedIcs`, `leaveIcs`, `/console/leave-feed`, `GET /leave/<token>.ics`).

**D-592 Betriebsferien.** Das Tablet trägt Tage ein, an denen das Restaurant geschlossen ist; Bestellungen bekommen dann 409 `closed`, die Disposition sieht die Tage im Urlaubskalender und kann die Fahrer informieren (`GET/POST /api/v1/closed`, `ops.restaurantClosed`, `closed_days`).

**D-593 Urlaub zurück per eAU.** Wird die eAU für eine Krankheit im Urlaub vermerkt, bekommt der Fahrer einen Push, wie viele Urlaubstage zurückkommen (§ 9 BUrlG; `leave_back`).

**D-594 Sondertage als Urlaubssperre.** Kommende Sondertage mit Bedarf von Hand ohne Sperre schlägt der Urlaubskalender als Sperren vor („Als Sperren übernehmen“).

**D-595 Nachträge drucken.** „Nachträge drucken“ bei den Tagesberichten: jede von Hand nachgetragene Arbeitszeit des Monats mit wer, wann, vom Fahrer eingetragen, Einwand und Antwort, für eine Prüfung (`/console/record-log`, `RecordLogPrint`).

**D-596 Zeitkonto nach MiLoG.** Die Fahrerkarte rechnet das Zeitkonto zusätzlich Monat für Monat: Plusstunden über 50 % der Vertragsstunden zeigt sie als über der Grenze, und jeden Plusmonat mit dem Monatsende 12 Monate später als „auszugleichen bis“ (§ 2 Abs. 2 MiLoG; `account.milog`). Die Fahrer-App zeigt in „Mein Monat“ „Ausgleich bis …“.

**D-597 Wartezeit EFZG.** Krankheit in den ersten vier Wochen nach dem Eintritt zählt im Lohn-CSV als eigene Spalte „Krank in der Wartezeit Std. (EFZG)“ statt als bezahlte Krankheit, und der Krank-Alarm nennt die Wartezeit (§ 3 Abs. 3 EFZG; `efzgWaiting`).

**D-598 Ersatzruhetag per Knopf.** Beim fehlenden Ersatzruhetag schlägt der Schichtplan einen Tag mit Schicht im Fenster vor; „{Tag} frei geben“ sagt die Schicht ab, trägt die Abwesenheit ein und schreibt die Schicht als „Neu ausgeschrieben: Ersatzruhetag“ aus (`/console/replacement-rest`).

**D-599 Befristung prüfen.** Die Fahrerkarte nimmt die Zahl der Verlängerungen auf; die Prüfung beim Eintritt und die 18-Uhr-Erinnerung warnen bei mehr als 2 Jahren oder mehr als drei Verlängerungen ohne Sachgrund (§ 14 Abs. 2 TzBfG; `fixedTermCheck`).

**D-600 Betriebsferien senken den Bedarf.** Der Urlaubskalender zeigt bei Schließtagen eines Restaurants dessen Anteil an den Bestellungen der letzten 8 Wochen und die bestätigten Schichten; „Bedarf −x %“ senkt den Bedarf an diesen Tagen, „Fahrer mit Schicht fragen“ schickt ihnen einen Push (`/console/closed-need`, `/console/closed-offer`).

**D-601 Einwände im Alarm-Push.** Der Alarm zu einem Einwand gegen eine Arbeitszeit hat den Knopf „Bleibt so“; er beantwortet den Einwand wie die Konsole und schickt dem Fahrer eine Nachricht.

**D-602 Urlaubsrunde erinnern.** Sieben Tage vor Ende einer Urlaubsrunde bekommen die Fahrer ohne Wunsch einmal einen Push „Liefo: Urlaubswünsche {Jahr}“.

**D-603 Untersuchung für Nachtarbeitnehmer.** Ab 10 Nachtarbeitstagen unter der Grenze vermerkt die Fahrerkarte, wann die arbeitsmedizinische Untersuchung angeboten wurde; nach 3 Jahren erinnert die 18-Uhr-Meldung 28 Tage vorher (§ 6 Abs. 3 ArbZG; `/console/night-exam`).

**D-604 Teil-Löschen per Alarm-Knopf.** Ist die Frist für die App-Daten eines ausgetretenen Fahrers erreicht, hat die Erinnerung den Knopf „App-Daten löschen“; Arbeitszeiten, Stundenzettel und Lohn bleiben.

**D-605 Arbeitszeit gegen Plan.** Trägt ein Fahrer selbst eine Arbeitszeit nach, nennt der Alarm die geplante Schicht und warnt, wenn sie eine halbe Stunde oder mehr vor dem Plan oder dem „Bin dabei“ beginnt oder eine Stunde länger als geplant ist (`recordCheck`).

**D-606 Früher schließen.** Restaurant und Tablet können einen einzelnen Tag ab einer Uhrzeit schließen (`close_min`); Bestellungen bekommen erst ab dann 409 „Heute ab HH:MM geschlossen“.

**D-607 Halbtage am Alarm-Handy.** Das Alarm-Handy zeigt „Heute Urlaub: Name (nachmittags)“, der Wochenbericht nennt halbe Tage mit ihrer Hälfte.

**D-608 Probezeit-Karte.** Läuft die Probezeit noch, zeigt die Prüfung auf der Fahrerkarte die Bilanz seit dem Eintritt: Schichten, verspätet, nicht erschienen, abgesagt, Krankheitstage, Unterweisungen.

**D-609 Willkommen als Häkchenliste.** Die Willkommenskarte der Fahrer-App zeigt Push, Kalender und Sprache als Liste mit Häkchen und fragt „PIN gemerkt“; das Ergebnis steht in der Eintrittsprüfung.

**D-610 Jugendliche Fahrer.** Mit dem Geburtsmonat erkennt Liefo Fahrer unter 18: Schichten nur 6–20 Uhr, höchstens 8 Stunden, nicht sonn- und feiertags, am 24. und 31.12. nicht nach 14 Uhr (JArbSchG §§ 8, 14, 17, 18). Zusagen und Übernahmen dagegen lehnt der Server ab, ohne „trotzdem“.

**D-611 Zeitkonto im Lohn-CSV.** Das Monats-CSV hat die Spalte „Zeitkonto Saldo Std.“ (`/console/accounts`).

**D-612 Resturlaub im Herbst.** Ab Oktober schlägt der Urlaubskalender Fahrern mit Resturlaub die zwei ruhigsten Wochen bis Jahresende vor und schickt ihnen den Vorschlag als Nachricht (`leave_suggest`).

**D-613 Faire Urlaubsrunde.** Wer im Vorjahr in der Runde abgelehnt wurde, bekommt Vorrang: der Plan markiert ihn, „Alle beantworten“ nimmt ihn zuerst (`leave_prio`).

**D-614 Schichtplan als Kalender-Abo.** Die Disposition kann den bestätigten Schichtplan aller Fahrer als Kalender abonnieren (`/console/shift-feed`, `GET /shifts/<token>.ics`, nur Vornamen).

**D-615 Lohnbüro-Paket verschlüsselt.** Mit Passwort verschlüsselt das Lohnbüro-Paket die Dateien mit AES-256 (WinZip AE-2); „liesmich.txt“ bleibt lesbar und sagt, wie man öffnet. Das Passwort geht auf anderem Weg ans Lohnbüro.

**D-616 Jahreswechsel beim Lohn.** Im Dezember nennt die Karte „Verdienstgrenzen“ die Fahrer, deren Stundenverdienst unter dem Mindestlohn des neuen Jahres liegt (14,60 € ab 01.01.2027, Aufstockung im Lohn-CSV), und für Minijobber die Stunden im Monat, die die neue Grenze von 633 € bei ihrem Verdienst erlaubt (`yearChange`).

**D-617 Zeitkonto beim Austritt.** Tritt ein Fahrer mit Plusstunden innerhalb von 14 Tagen aus, erinnert die 18-Uhr-Meldung: bis zum Ende des Folgemonats ausgleichen, mit Freizeit vorher oder im Lohn (§ 2 Abs. 2 MiLoG).

**D-618 Sechs Wochen Entgeltfortzahlung.** Krankmeldungen direkt hintereinander und solche, die die Disposition als dieselbe Krankheit markiert, zählen zusammen (`efzgChains`). Ab dem 36. Tag nennen der Krank-Alarm und die 18-Uhr-Meldung das Ende; Tage danach stehen im Lohn-CSV in „Krank nach 6 Wochen Std. (EFZG)“ statt in „Krank“ (§ 3 Abs. 1 EFZG; `/console/sick-cont`, `sick_pay` im Plan).

**D-619 Wenig Stunden zuerst.** Beim Fragen nach offenen Schichten kommen Fahrer, die im Monat (gefahren und geplant) unter ihren vereinbarten Stunden liegen, direkt nach denen unter ihrer Mindeststundenzahl der Woche (`monthDueMin`).

**D-620 Ausgleich vorschlagen.** Auf der Fahrerkarte schickt „Ausgleich vorschlagen“ dem Fahrer die zwei ruhigsten Wochen vor der Frist seiner ältesten Plusstunden (`/console/settle-suggest`, `quietWeeks(…, until)`).

**D-621 Früher Schluss anbieten.** Schließt ein Restaurant einen Tag früher, fragt „Fahrer mit Schicht fragen“ nur die, deren Schicht über die Schließzeit hinausgeht, und bietet früheren Schluss an.

**D-622 Mutterschutz.** Mit voraussichtlichem Entbindungstag und „Schutz bis“ lehnt Liefo Schichten zwischen 20 und 6 Uhr und in den 8 Wochen nach der Entbindung ab, auch mit „trotzdem“; die 6 Wochen davor sowie Sonn- und Feiertage gehen nur mit „trotzdem“, also wenn sie es selbst will (MuSchG §§ 3, 5, 6; `motherRules`, 409 `mother`). Offene Schichten nimmt sie in diesen Fällen nicht selbst.

**D-623 Pausen unter 18.** Für Jugendliche gilt die Pause des Gesetzes statt der Regel der Disposition: Erinnerung eine halbe Stunde vor 4,5 Stunden, 30 Minuten, über 6 Stunden 60 (§ 11 JArbSchG; `minorBreak`).

**D-624 Untersuchungen unter 18.** Ohne Bescheinigung über die Erstuntersuchung der letzten 14 Monate keine Schicht (§ 32 JArbSchG); 9 Monate nach dem Eintritt erinnert Liefo an die Nachuntersuchung, nach 14 Monaten ohne sie keine Schicht mehr (§ 33 Abs. 3; `youthExamBlockers`).

**D-625 Nachtstunden prüfen.** Der Monats-Check meldet Nachtstunden, wenn die Spalte „Nacht“ im Lohn-CSV abgewählt ist: Nachtarbeitnehmer bekommen einen Zuschlag oder freie Tage (§ 6 Abs. 5 ArbZG).

**D-626 Glätte.** Von November bis März holt die Schicht-Erinnerung die Vorhersage mit Temperatur; bei Frost mit Niederschlag (in der Stunde oder den zwei davor) steht „Glätte möglich ab … Uhr – langsam fahren, Abstand halten“ darin, der Schichtplan zeigt es auch (`iceHours`, `ice_today`).

**D-627 Probezeit mit Bilanz.** Zwei Wochen vor dem Ende der Probezeit nennt die 18-Uhr-Meldung Schichten, Verspätungen, Fehlen, Absagen und Krankheitstage.

**D-628 Urlaubsrunde als Vorschlag.** „Vorschlag ansehen“ zeigt, was „Alle innerhalb der Regeln genehmigen“ entscheiden würde, mit Grund, ohne zu speichern (`leaveRoundDraft`, `dry`).

**D-629 Unterweisung je Fahrer.** Hat ein Fahrer seit über einem Jahr keine Unterweisung bestätigt, nennen ihn die Prüfung auf der Fahrerkarte und die 18-Uhr-Meldung (§ 12 ArbSchG; `lastInstructionAck`).

**D-630 Aushang für Jugendliche.** Der Wochenplan zum Drucken listet Arbeitszeit und Pausen der Fahrer unter 18 (§ 48 JArbSchG; `youthNotice`).

**D-631 „Heute bis 14:00“ am Tablet.** `GET /api/v1/restaurant` liefert `closes_today_min`; das Tablet zeigt die frühe Schließzeit im Kopf.

**D-632 Offene Schichten im Kalender.** Das Kalender-Abo der Disposition enthält offene Schichten als „Offen (noch niemand)“, bis jemand sie übernimmt.

**D-633 Passwort vorschlagen.** Für das Lohnbüro-Paket schlägt Liefo 20 zufällige Zeichen in Vierergruppen vor (etwa 99 Bit, ohne i, l, o, 0, 1); Wörter wären leichter zu diktieren, aber zu schwach gegen Ausprobieren.

**D-634 Mein Vertrag.** „Mein Monat“ in der Fahrer-App zeigt Eintritt, Probezeit, Befristung, Austritt und die vereinbarten Wochenstunden.

**D-635 Bedarf zurücknehmen.** Nach „Bedarf −x %“ für Betriebsferien setzt „Zurücknehmen“ den Bedarf dieser Tage wieder auf den von vorher (`closedNeedUndo`).

**D-636 Ruhe und Tage unter 18.** Für Fahrer unter 18 lehnen Bestätigen und Übernehmen eine Schicht ab, wenn zur Schicht davor oder danach keine 12 Stunden Freizeit bleiben (§ 13 JArbSchG) oder es in der Woche (Montag bis Sonntag) der sechste Tag wäre (§ 15; `minorWeekBlockers`). Die 12 Stunden greifen erst, wenn Schichten vor 10 Uhr möglich werden; heute sichern sie das ab.

**D-637 Urlaub unter 18.** Der Urlaub nach Gesetz richtet sich nach dem Alter zu Beginn des Jahres: 30, 27 oder 25 Werktage, umgerechnet auf die Arbeitstage pro Woche (§ 19 JArbSchG; `youthLeaveByLaw`). Aus dem Geburtsmonat; im Zweifel der höhere Anspruch.

**D-638 Mutterschutz melden.** Ist ein Entbindungstag eingetragen, erinnert die 18-Uhr-Meldung einmal an die unverzügliche Benachrichtigung der Aufsichtsbehörde (§ 27 MuSchG, in Baden-Württemberg das Regierungspräsidium) und an die Gefährdungsbeurteilung (§ 10); „Aufsichtsbehörde benachrichtigt“ auf der Fahrerkarte beendet es.

**D-639 Daten für die Entgeltbescheinigung.** Ab Tag 36 einer Krankheit druckt die Fahrerkarte Personalnummer, Eintritt, vereinbarte Stunden, Ende der Entgeltfortzahlung und Arbeitszeit und Brutto des Monats vor der Krankheit für das Lohnbüro (`/console/sick-cert`). Das Lohnbüro meldet per DTA; Liefo schickt nichts an die Kasse.

**D-640 Zeitkonto rechtzeitig.** Zwei Monate bevor Plusstunden nach 12 Monaten ausgeglichen sein müssen, erinnert die 18-Uhr-Meldung (§ 2 Abs. 2 MiLoG).

**D-641 Probezeit: letzter Zugang.** Die Meldung zwei Wochen vor Ende der Probezeit nennt den letzten Tag, an dem eine Kündigung mit zwei Wochen Frist zugehen muss, und das Ende danach (§ 622 Abs. 3 BGB; `probationNotice`).

**D-642 Nachweisgesetz.** Die Eintrittsprüfung fragt „Vertragsbedingungen ausgehändigt“; ohne Datum erinnert die 18-Uhr-Meldung ab 7 Tagen vor dem Eintritt: Entgelt, Arbeitszeit und Vertragsparteien spätestens am ersten Arbeitstag.

**D-643 Befristung vor Arbeitsbeginn.** Bei einer Befristung fragt die Prüfung „unterschrieben am“: nach dem ersten Arbeitstag unterschrieben gilt der Vertrag als unbefristet (§ 14 Abs. 4 TzBfG); zwei Wochen vor dem Eintritt erinnert die 18-Uhr-Meldung.

**D-644 Letzte Bestellung.** Beim früheren Schluss stellt das Tablet „letzte Bestellung … min vorher“ ein; ab dann lehnt die API Bestellungen mit der Uhrzeit ab (`last_order_min`).

**D-645 Öffnungszeiten.** Das Tablet trägt je Wochentag von–bis oder Ruhetag ein (`GET/POST /api/v1/opening-hours`); außerhalb lehnt die API Bestellungen mit 409 ab. Tage ohne Eintrag bleiben ohne Einschränkung, damit nichts unerwartet zugeht.

**D-646 Ausweichwoche.** Der Vorschlag der Urlaubsrunde nennt für einen abgelehnten Wunsch die nächste Woche davor oder danach (bis 4 Wochen, gleiches Jahr), die die Regeln erfüllen würde.

**D-647 Woche antippen.** „Ausgleich vorschlagen“ schickt die ruhigen Wochen als Antworten zum Antippen; der Fahrer wählt in der App, die Disposition sieht die Wahl als Antwort (`choices`).

**D-648 Glätte wie Regen.** „Glätte wie Regen“ zählt die Glättestunden (11–22 Uhr) aus derselben Vorhersage zu den Regenstunden: mehr Bedarf und Regen-Zuschlag für Lücken (`iceBoost`).

**D-649 Unterweisung Glätte.** „Vorlage Glätte“ füllt die Nachricht an alle mit einer Unterweisung zum Fahren bei Glätte und setzt „Wichtig“, damit jeder bestätigt (§ 12 ArbSchG).

**D-650 Midijob-Hinweis.** Liegt ein Minijobber in drei der letzten 12 Monate über der Grenze, nennt die Karte „Verdienstgrenzen“ die Monate: dann ist es kein Minijob mehr, sondern Übergangsbereich bis 2.000 € (`midijobHint`).

**D-651 Mutterschutz im Lohn-CSV.** Die Spalte „Mutterschutz gesperrt Std. (§ 18 MuSchG)“ nennt die Stunden ihrer Standardwoche, die das Nachtverbot im Monat sperrt, außerhalb der Schutzfristen (`motherBlockMin`); Grundlage für den Mutterschutzlohn, den das Lohnbüro rechnet.

**D-652 Dieselbe Krankheit?** Kommt eine Krankmeldung 2 bis 15 Tage nach der letzten, fragt die Meldung ans Alarm-Handy und die Fahrerkarte, ob es dieselbe Krankheit ist; angekreuzt zählt sie zu den sechs Wochen (`sickNear`).

**D-653 Offene Schichten im Fahrer-Kalender.** Das Kalender-Abo des Fahrers enthält offene Schichten der nächsten 14 Tage als „Offene Schicht“ (frei, nicht an seinen Schichttagen), bis jemand sie übernimmt.

**D-654 Garantielöhne mitziehen.** Statt eines Knopfs „auf 14,60 € anheben“ (die Aufstockung auf den Mindestlohn rechnet Liefo ohnehin) hebt „Garantielöhne mitziehen“ Garantielöhne über dem Mindestlohn ab Januar um denselben Schritt an (2027: 0,70 €), und „Fahrer darunter informieren“ schreibt den Fahrern unter dem neuen Mindestlohn (`/console/wage-year`).

**D-655 Aushang Jugendliche.** Mit Fahrern unter 18 fragt der Schichtplan nach der Aufsichtsbehörde; der gedruckte Wochenplan nennt das Gesetz und die Anschrift (§ 47 JArbSchG), die Eintrittsprüfung erinnert, solange sie fehlt.

**D-656 Sonntag in der Schwangerschaft.** Bestätigt die Disposition eine Sonn- oder Feiertagsschicht einer Schwangeren „trotzdem“, sagt Liefo dazu, dass die Aufsichtsbehörde zu benachrichtigen ist (§ 27 Abs. 1 Nr. 2 MuSchG) und ihre Erklärung schriftlich aufzuheben ist (`authority_hint`).

**D-657 Sechs neue Wochen.** Ist eine Krankmeldung als dieselbe Krankheit markiert, beginnt trotzdem ein neuer Anspruch, wenn sie sechs Monate nicht deswegen krank war oder seit Beginn der ersten Krankmeldung zwölf Monate vergangen sind (§ 3 Abs. 1 Satz 2 EFZG; `efzgChains` mit `renewed`).

**D-658 BEM.** Mehr als 42 Krankheitstage in 12 Monaten: die 18-Uhr-Meldung erinnert einmal im Jahr an das Betriebliche Eingliederungsmanagement (§ 167 Abs. 2 SGB IX), die Prüfung zeigt es.

**D-659 Schutzfristen als Abwesenheit.** Mit dem Entbindungstag sind sechs Wochen davor bis acht Wochen danach Abwesenheit (`motherAbsences`), ohne Einträge in der Datenbank; „arbeitet in den 6 Wochen davor auf eigenen Wunsch“ kürzt auf die Zeit danach.

**D-660 Bedarf nach Öffnungszeiten.** In Stunden, in denen kein Restaurant offen hat, ist der Bedarf 0 (`openNeedCut`). Ein Restaurant ohne Öffnungszeiten gilt als offen, damit nichts unerwartet wegfällt.

**D-661 Geänderte Öffnungszeiten.** Ändert ein Restaurant die Öffnungszeiten, meldet Liefo bestätigte Schichten der nächsten 14 Tage, die jetzt außerhalb liegen, ans Alarm-Handy; die API gibt sie als `affected` zurück.

**D-662 Vorerkrankungen.** Der Druck für die Krankenkasse listet die eigenen Krankmeldungen der 12 Monate davor (`priorSick`).

**D-663 Gewählte Woche eintragen.** „Ausgleich vorschlagen“ schickt zu jeder Antwort die Tage mit; hat der Fahrer eine Woche angetippt, trägt „Als Freizeitausgleich eintragen“ sie als Abwesenheit ein (`/console/settle-take`, `ops.settleFree`).

**D-664 Aushang in der App.** Fahrer unter 18 sehen in der App den Link zum Jugendarbeitsschutzgesetz und die Aufsichtsbehörde (`youth_notice`).

**D-665 Niederschrift drucken.** Die Fahrerkarte druckt die Vertragsbedingungen nach § 2 NachwG aus den gespeicherten Daten (Beginn, Befristung, Probezeit, Stunden, Lohn, Urlaub, Kündigung); was Liefo nicht weiß, bleibt als Linie zum Ausfüllen.

**D-666 Ferienarbeit von Schülern.** Mit „schulpflichtig“ lehnen Bestätigen und Übernehmen eine Schicht ab, wenn sie eine fünfte Woche mit Arbeit im Kalenderjahr wäre (§ 5 Abs. 4 JArbSchG; `schoolWeeksBlocker`). Ob Ferien sind, prüft Liefo nicht.

**D-667 Erste Glätte.** Ist Glätte angesagt und die Unterweisung „Fahren bei Glätte“ diesen Winter noch nicht verschickt, erinnert die 18-Uhr-Meldung einmal je Winter.

**D-668 Midijob im Lohn-CSV.** Die Spalte „Midijob-Hinweis“ steht bei Minijobbern mit drei oder mehr Monaten über der Grenze auf „ja“.

**D-669 Kalender nur mit erlaubten Schichten.** Das Kalender-Abo zeigt nur offene Schichten, die der Fahrer nach Jugendarbeitsschutz, Mutterschutz und Ruhezeit nehmen darf.

**D-670 Letzte Bestellung am Tablet.** `GET /api/v1/restaurant` nennt `last_order_today_min` (vor dem früheren Schluss oder Ende der Öffnungszeit); das Tablet zeigt sie oben.

**D-671 Feiertage.** Öffnungszeiten haben eine eigene Zeile „Feiertag“ (`h`), die an Feiertagen in Baden-Württemberg statt des Wochentags gilt.

**D-672 Urlaub unter 18 in der App.** „Mein Monat“ nennt Fahrern unter 18 den Mindesturlaub nach § 19 JArbSchG.

**D-673 Lohn ab Januar in der App.** „Mein Monat“ nennt den Stundenlohn und im Dezember den ab 1. Januar.

**D-674 Kündigung in der Probezeit.** Solange die Probezeit läuft, druckt die Fahrerkarte eine Vorlage mit dem Zugangstag, dem Ende zwei Wochen danach und dem Hinweis zur Arbeitsuchendmeldung; nach Ende der Probezeit warnt sie. Nur schriftlich mit Unterschrift (§ 623 BGB).

**D-675 Öffnungszeiten auf dem Wochenplan.** Der gedruckte Wochenplan nennt die Öffnungszeiten der Restaurants, gleiche Tage zusammengefasst.

**D-676 Ferienarbeit in Arbeitstagen.** Die vier Wochen Ferienarbeit von Schülern zählen als 20 Arbeitstage im Kalenderjahr (Fünf-Tage-Woche), nicht mehr als Kalenderwochen (`schoolWeeksBlocker`, `SCHOOL_WORK_DAYS`).

**D-677 Nur in den Schulferien.** Liefo kennt die Schulferien in Baden-Württemberg für das Schuljahr 2026/27 (`SCHOOL_HOLIDAYS_BW`, `schoolFreeBW`). Eine Schicht eines Schulpflichtigen außerhalb davon bestätigt die Disposition nur „trotzdem“ (bewegliche Ferientage der Schule kennt Liefo nicht); Übernehmen in der App und das Kalender-Abo lassen sie weg (`schoolTermAsk`). Außerhalb des bekannten Schuljahrs prüft Liefo nicht.

**D-678 BEM-Verlauf.** Je Fahrer Runden aus angeboten, Zusage oder Ablehnung und Abschluss (`ops.bem`, `/console/bem`, `bemStep`). Gezählt wird nach dem Abschluss oder der Ablehnung neu; während einer Runde erinnert Liefo nicht (`bemDue`, BAG 18.11.2021 – 2 AZR 138/21). Die 18-Uhr-Meldung erinnert einmal je Runde (`|bem|<Abschluss>`), die Fahrerkarte zeigt Stand und Knöpfe, der Plan `bem` und `bem_due`.

**D-679 BEM-Einladung.** Die Fahrerkarte druckt eine Einladung mit Anlass, Freiwilligkeit, Vertrauensperson, Datenschutz und Antwortabschnitt (`BemInvitePrint`).

**D-680 Sonntag in der Schwangerschaft auf Papier.** Lehnt das Bestätigen eine Sonn- oder Feiertagsschicht einer Schwangeren ab, druckt „Meldung und Erklärung drucken“ vor dem „Trotzdem“ die Benachrichtigung an die Aufsichtsbehörde (§ 27 Abs. 1 Nr. 2 b MuSchG) mit Ersatzruhetag und Alleinarbeit und ihre widerrufliche Erklärung (§ 6 Abs. 1 MuSchG; `MotherSundayPrint`).

**D-681 Änderungsnachweis.** „Änderung mitteilen“ in der Fahrerkarte druckt eine geänderte Bedingung mit bisher, neu und Stichtag, spätestens an dem Tag auszuhändigen (§ 3 NachwG; `ChangeNoticePrint`).

**D-682 Mitteilung zum Mindestlohn.** Im Dezember druckt „Mitteilungen Stundenlohn drucken“ je Fahrer, dessen Stundenlohn zum 1. Januar steigt, eine Seite mit altem und neuem Lohn (`wageChangePages`). Ändert sich nur das Gesetz, ist das keine Pflicht (§ 3 Abs. 1 Satz 2 NachwG); der Druck sagt das.

**D-683 Arbeitsuchend melden.** Ab vier Monaten vor dem Ende einer Befristung oder einem Austritt nennt die Fahrer-App den Tag, bis zu dem er sich arbeitsuchend melden muss (drei Monate vorher, sonst binnen drei Tagen; § 38 Abs. 1 SGB III), mit Link zur Agentur für Arbeit (`jobSeek`, `job_seek`). Die 18-Uhr-Meldung erinnert die Disposition einmal (`|seek|<Ende>`), die Eintritts-Prüfung zeigt es.

**D-684 Sondertage in den Öffnungszeiten.** Einzelne Tage (`JJJJ-MM-TT`, bis ein halbes Jahr voraus) haben eigene Zeiten oder „zu“ und gehen vor Feiertag und Wochentag; vergangene fallen beim Speichern weg. Am Tablet „Sondertag“.

**D-685 Letzte Bestellung naht.** 15 Minuten vor der letzten Bestellung färbt das Tablet die Anzeige, zeigt die Minuten und spielt einmal am Tag einen Ton.

**D-686 Offen jetzt.** `GET /api/v1/restaurant` nennt `open_now` und `next_open` (Tag, Minute) aus Öffnungszeiten, Sondertagen und Schließtagen, sieben Tage voraus; ohne Öffnungszeiten beide null (`openState`).

**D-687 Bestellschluss auf der Bestellseite.** Die Bestellseite (Mock-Kasse) zeigt im Live-Modus „Bestellungen heute bis …“ oder „Gerade geschlossen – wieder ab …“.

**D-688 Gefährdungsbeurteilung Mutterschutz.** Im Abschnitt Mutterschutz druckt die Fahrerkarte eine Checkliste nach §§ 10, 11 MuSchG für die Lieferarbeit (Lasten, Fahrzeug, Stürze und Überfälle, Leistungslohn, Alleinarbeit, Ausruhen) mit Ergebnis und angebotenem Gespräch (`MotherRiskPrint`).

**D-689 Stillzeiten.** „Stillt bis“ (höchstens zwölf Monate nach der Entbindung) zeigt an bestätigten Schichten die bezahlte Stillzeit (2× 30 min, über 8 h 2× 45 min; § 7 Abs. 2, § 23 MuSchG); das Bestätigen meldet sie (`nursingBreakMin`, `nursing_hint`, `employment.nursingUntil`).

**D-690 U1-Liste.** „U1/U2-Liste“ beim Lohn lädt je Monat die Krankmeldungen mit Tagen und Tagen mit Entgeltfortzahlung (nicht in den ersten vier Wochen, nicht nach sechs Wochen derselben Krankheit) als CSV fürs Lohnbüro (`/console/u-lists`, `uLists`, `uListsCsv`).

**D-691 U2-Liste.** Dieselbe CSV nennt die Schutzfristen im Monat und die Stunden des Nachtverbots (Mutterschutzlohn, D-651). Die Beträge kommen aus der Lohnabrechnung.

**D-692 Berufsschultage.** Wochentage der Berufsschule (Mo–Sa) machen den Fahrer an diesen Tagen für zehn Wochen abwesend, nicht in den Schulferien und an Feiertagen (`vocationalAbsences`, `employment.vocationalDays`); eine Schicht an so einem Tag bestätigt die Disposition nur „trotzdem“ (§ 9 JArbSchG, § 15 BBiG).

**D-693 Freizeitausgleich beim Fahrer.** „Mein Monat“ und das Kalender-Abo zeigen die eingetragenen Wochen Freizeitausgleich (`settle_free`, ganztägige Einträge).

**D-694 Schutzfrist in „Mein Monat“.** „Mein Monat“ nennt der Fahrerin die Schutzfrist, das Ende des Schutzes und die Stillzeit (`mother`).

**D-695 Daten für die Arbeitsbescheinigung.** Mit Austrittstag druckt die Fahrerkarte Beschäftigungszeit, Arbeitszeit, Urlaubsabgeltung und die vollen Monate vor dem Austritt (Tage, Stunden, Brutto ohne Trinkgeld) fürs Lohnbüro, das die Bescheinigung über BEA schickt (`workCertMonths`, `WorkCertPrint`).

**D-696 Bezahlte Stillzeit im Lohn-CSV.** Die Lohn-CSV hat die Spalte „Stillzeit bezahlt Std. (§ 23 MuSchG)“: an jedem gefahrenen Tag zwischen Entbindung und „Stillt bis“ 1 Stunde, bei Schichten über 8 Stunden 1,5; sie ist keine Pause und wird nicht nachgearbeitet (`nursingHours`, Spalte `nursing`, auch mit Lohnart).

**D-697 Bewegliche Ferientage.** Bei Schulpflichtigen trägt die Fahrerkarte bis zu zehn schulfreie Tage der eigenen Schule ein; an ihnen fragt das Bestätigen nicht nach den Schulferien (`employment.schoolFreeDays`, `school_free_days`).

**D-698 Schulferien bis 2029.** Die Tabelle der Schulferien Baden-Württemberg reicht bis zum Ende der Sommerferien 2029. Ist bei einem Schulpflichtigen in 60 Tagen kein Ferienstand mehr bekannt, meldet die Prüfung bei Ein- und Austritt, die Ferien selbst zu prüfen (`school_holidays`).

**D-699 Unterricht bis.** Je Berufsschultag lässt sich das Unterrichtsende eintragen (7–18 Uhr). Dann ist der Tag nicht mehr ganz frei; eine Schicht davor bestätigt die Disposition nur „trotzdem“, offene Schichten davor bekommt er nicht (`vocationalEnd`, `vocationalDates`, `vocationalAsk`). Ohne Uhrzeit bleibt der ganze Tag frei (D-692).

**D-700 BEM-Gespräche.** In einer laufenden BEM-Runde trägt die Fahrerkarte Gespräche mit vereinbarten Maßnahmen und Ergebnis ein (ohne Diagnosen) und druckt den Verlauf (`/console/bem` Schritt `talk`, `BemLogPrint`).

**D-701 Ersatzruhetag in der Schwangerschaft.** Arbeitet eine Schwangere oder Stillende in einer Woche sonn- oder feiertags, braucht sie einen freien Werktag in derselben Woche; sonst fragt das Bestätigen „trotzdem“ und die offene Schicht geht über die Disposition (`replacementRestMissing`, § 6 Abs. 1 Nr. 3 MuSchG).

**D-702 Beschäftigungsverbot.** „Beschäftigungsverbot ab/bis“ (ohne Ende bis zur Schutzfrist) sperrt Schichten, steht als Abwesenheit im Plan und als „U2 Beschäftigungsverbot“ mit Tagen in der U1/U2-Liste (`banFrom`, `banUntil`, `motherBanAbsences`, `u2.kind`).

**D-703 Gefährdungsbeurteilung vermerkt.** „angepasst am“ hält fest, wann die Gefährdungsbeurteilung für sie angepasst wurde; bis dahin erinnern die Alarm-Handys einmal je Schwangerschaft und die Prüfung zeigt den Punkt offen (`riskDoneAt`, § 10 Abs. 2 MuSchG).

**D-704 Kein Tempo-Lohn in der Schwangerschaft.** Fahrerkarte und Prüfung weisen bei Schwangeren darauf hin, dass Bezahlung pro Lieferung und km Arbeit mit Tempo-Lohn ist und nach Stunden bezahlt werden muss (§ 11 Abs. 6 Nr. 1 MuSchG).

**D-705 Notruf-Knopf.** „SOS“ in der Fahrer-App zeigt 112 und 110 zum Antippen und alarmiert auf Wunsch die Alarm-Handys sofort, mit Standort, wenn das Handy ihn hergibt (OpenStreetMap-Link), höchstens einmal je Minute (`/driver/sos`, `sosLog`). Erreicht der Notruf kein Alarm-Handy (`sent: 0`), sagt die App das und verweist auf 112/110 und die Disposition.

**D-706 Benachrichtigung der Aufsichtsbehörde.** Die Fahrerkarte druckt die Benachrichtigung nach § 27 Abs. 1 MuSchG mit Name, Entbindungstermin oder Stillzeit, Tätigkeit, Wochenstunden, Sonntagsarbeit und Gefährdungsbeurteilung (`MotherReportPrint`).

**D-707 Urlaubsbescheinigung.** Mit Austrittstag druckt die Fahrerkarte im Austrittsjahr die Bescheinigung über gewährten und abgegoltenen Urlaub (`LeaveCertPrint`, § 6 Abs. 2 BUrlG).

**D-708 Einfaches Zeugnis.** Mit Austrittstag druckt die Fahrerkarte ein einfaches Zeugnis mit Art und Dauer der Tätigkeit, ohne Bewertung und ohne Grund des Endes (`ReferencePrint`, § 109 GewO).

**D-709 Änderung vorbereitet.** Ändern sich die vereinbarten Stunden, füllt die Fahrerkarte „Änderung mitteilen“ mit alt, neu und Datum und klappt es auf.

**D-710 Wann wieder offen.** `409 closed` bei `POST /api/v1/orders` nennt in `error.next_open`, wann das Restaurant wieder Bestellungen annimmt, bis 31 Tage voraus.

**D-711 Heiligabend und Silvester vorschlagen.** Im November und Dezember schlägt das Tablet Heiligabend bis 14 Uhr und Silvester bis 18 Uhr als Sondertage vor, solange sie fehlen.

**D-712 U1 mit Stunden und Betrag.** Die U1-Zeilen nennen die geplanten Stunden der fortgezahlten Krankheitstage aus den Tagesberichten und das Entgelt dafür mindestens nach Mindest- oder Garantielohn (`paid_min`, `paid_cents`, `sickPlanMin`).

**D-713 Daten Mutterschaftsgeld.** Mit Entbindungstermin druckt die Fahrerkarte die drei abgerechneten Monate vor der Schutzfrist (Brutto ohne Trinkgeld) mit Feldern für Netto, Netto je Kalendertag und Zuschuss über 13 € (`maternityMonths`, `MaternityPayPrint`, §§ 20, 21 MuSchG).

**D-714 Mutterschutzgesetz in der App.** Ein Haken im Schichtplan zeigt allen Fahrern in der App den Hinweis auf das Mutterschutzgesetz mit Link (`/console/law-notice`, `mother_notice`, § 26 MuSchG).

**D-715 Berufsschule in Woche und Kalender.** Die Fahrer-App nennt die Berufsschultage der nächsten zwei Wochen mit Unterrichtsende, das Kalender-Abo trägt sie ganztägig ein (`vocational`, „Berufsschule bis …“).

**D-716 Notruf quittieren.** Alarm-Handy (`#/alarm`, „Gesehen, ich rufe an“) und Schichtplan („Notrufe (7 Tage)“) quittieren einen Notruf; die Fahrer-App fragt alle 15 s nach und zeigt „Die Disposition hat deinen Notruf gesehen“. Ohne Quittung nach 3 Minuten geht der Alarm einmal erneut raus (`/alarm/sos-ack`, `/console/sos-ack`, `/driver/sos-state`, `sos_open`, `sos`).

**D-717 Ersatzruhetag vorschlagen.** Fehlt einer Schwangeren nach Sonntagsarbeit der freie Werktag und bestätigt die Disposition trotzdem, nennt die Antwort die erste Schicht der Woche ab morgen; ein Tipp gibt diesen Tag frei (`rest_suggest`, `/console/replacement-rest`).

**D-718 Kündigungsschutz.** In der Schwangerschaft bis vier Monate nach der Entbindung, mindestens bis zum Ende der Schutzfrist, und in der Elternzeit ab acht Wochen vor ihrem Beginn sperrt die Fahrerkarte die Vorlage zur Kündigung in der Probezeit; die Prüfung nennt das Ende (`noDismissalUntil`, § 17 MuSchG, § 18 BEEG).

**D-719 Mutterschutzlohn geschätzt.** U2-Zeilen eines Beschäftigungsverbots tragen den Durchschnitt je Kalendertag aus den drei Monaten vor der Schwangerschaft (Tagesberichte, ohne Trinkgeld) und den Betrag für die Tage im Monat (`motherAvgDayCents`, `avg_day_cents`, `pay_cents`, CSV-Spalte „Mutterschutzlohn geschätzt EUR“).

**D-720 Lohn-CSV mit Verbotstagen.** Die Monats-CSV hat die Spalte „Beschäftigungsverbot Tage (§ 18 MuSchG)“ (`ban`, `banDaysInMonth`).

**D-721 12 Wochen nach der Geburt.** „12 Wochen nach der Geburt“ (Früh-, Mehrlingsgeburt, Behinderung) verlängert Schutzfrist, Sperren und Abwesenheit nach der Entbindung (`longProtect`, `afterBirthDays`, § 3 Abs. 2 MuSchG).

**D-722 Elternzeit.** Elternzeit von–bis steht als Abwesenheit im Plan; Fahrerkarte und Prüfung nennen die mögliche Urlaubskürzung um ein Zwölftel je vollem Monat, nur mit Erklärung (`parentalFrom`, `parentalUntil`, `parentalAbsences`, `parentalFullMonths`, § 17 BEEG).

**D-723 Austrittspapiere.** Bei Austritt hakt die Fahrerkarte Urlaubsbescheinigung, Zeugnis, Arbeitsbescheinigung und Lohnsteuerbescheinigung als übergeben ab; die Prüfung zeigt, was fehlt, eine Woche nach dem Austritt erinnern die Alarm-Handys einmal (`exitDocs`, `|docs|<Austritt>`).

**D-724 Stillpause in der App.** Mit eingetragener Stillzeit startet und beendet die Fahrerin Stillpausen in der App; die Lohn-CSV nimmt an diesen Tagen die echten Minuten statt der Pauschale (`/driver/nursing`, `ops.nursingLog`, `nursing_log`).

**D-725 Teil-Beschäftigungsverbot.** „nur über … h am Tag“ macht aus dem Verbot eine Tagesgrenze: längere Schichten gesperrt, keine Abwesenheit, keine U2-Tage (`banMaxMin`).

**D-726 Blockunterricht.** Bis zu zehn Blöcke Berufsschule (je höchstens 10 Wochen) machen Montag bis Freitag ganz frei, auch in Kalender und „Meine Woche“ (`vocationalBlocks`).

**D-727 Gefährdungsbeurteilung Jugendliche.** Für Fahrer unter 18 vermerkt und druckt die Fahrerkarte die Beurteilung; bis dahin erinnern die Alarm-Handys einmal, die Prüfung zeigt sie offen (`youthRiskAt`, `YouthRiskPrint`, `|yrisk|`, § 28a JArbSchG).

**D-728 Unterweisung halbjährlich.** Unter 18 erinnert Liefo je Halbjahr, wenn keine Unterweisung in 182 Tagen bestätigt ist; die Prüfung zeigt den Stand (`|yinst|<Jahr>H1/H2`, § 29 Abs. 2 JArbSchG).

**D-729 BEM ohne Gespräch.** Läuft eine BEM-Runde 90 Tage ohne Gespräch, erinnern die Alarm-Handys einmal (`|bemtalk|<letztes Gespräch>`).

**D-730 Kasse nennt „wieder ab“.** Lehnt die API eine Bestellung mit 409 `closed` ab, zeigt die Kasse die Meldung mit `next_open`.

**D-731 Sondertage im Schichtplan.** Der Schichtplan und der Aushang nennen die Sondertage der Woche aus den Öffnungszeiten (`specialDays`).

**D-732 Mutterschutz im Kalender.** Das Kalender-Abo trägt Schutzfrist, Beschäftigungsverbot und Elternzeit ganztägig ein.

**D-733 U1/U2 je Fall.** „U1/U2 je Fall drucken“ gibt jede Erstattung als Seite mit Zeitraum, Tagen und Betrag aus (`UClaimPrint`).

**D-734 Qualifiziertes Zeugnis.** Mit Note (sehr gut bis ausreichend) setzt das Zeugnis die üblichen Formulierungen zu Leistung und Verhalten ein (`REFERENCE_GRADES`).

**D-735 Berufsschule auf dem Aushang.** Der Wochenplan-Aushang nennt die Berufsschultage mit Unterrichtsende (`vocational_week`).

**D-736 Fehlgeburt ab der 13. Woche.** Tag und Woche (13–23) einer Fehlgeburt ersetzen den Entbindungstermin: Schutzfrist 2, 6 oder 8 Wochen (ab 13., 17., 20. Woche) als Sperre und Abwesenheit, außer sie erklärt sich zur Arbeit bereit (dann „trotzdem“); vier Monate Kündigungsschutz; ein Beschäftigungsverbot endet damit (`miscarriage`, `miscarriageWeek`, `miscarriageWork`, `miscarriageSpan`, § 3 Abs. 5, § 17 Abs. 1 Nr. 2 MuSchG).

**D-737 Elternzeit in Abschnitten.** Bis zu zwei weitere Abschnitte neben dem ersten; jeder ist Abwesenheit und hat eigenen Kündigungsschutz davor (`parentalMore`, `parentalParts`, § 16 Abs. 1 BEEG, BAG 2 AZR 213/25).

**D-738 Kündigungsschutz ab dem Antrag.** Mit dem Tag des Antrags beginnt der Schutz ab dem Antrag, höchstens 8 Wochen vor dem Abschnitt, nach dem 3. Geburtstag 14 Wochen; ohne Tag bleibt es pauschal bei 8 Wochen. Ein Antrag unter 7 bzw. 13 Wochen vorher steht in der Prüfung (`parentalAsked`, `parentalProtectFrom`, §§ 16, 18 BEEG).

**D-739 Notruf-Probe.** „Probe-Alarm“ in der Fahrer-App: markiert, 8–22 Uhr, höchstens alle 10 Minuten, kein zweiter Alarm; Alarm-Handy und Konsole zeigen „Probe“, der Fahrer sieht die Quittung (`test`).

**D-740 SMS und Anruf ohne Daten.** Mit eingetragenem Notruf-Telefon der Disposition zeigt das Notruf-Fenster „SMS an die Disposition“ (mit letztem Standort) und „Disposition anrufen“ (`/console/dispatch-phone`, `dispatch_phone`).

**D-741 Mutterschutzlohn aus echten Zahlen.** Unter dem Beschäftigungsverbot trägt das Lohnbüro den Verdienst der drei Monate vor der Schwangerschaft ein; die U1/U2-Liste rechnet damit statt zu schätzen (`motherPayBase`, `motherRealDayCents`, `pay_source`, § 21 MuSchG).

**D-742 Urlaubskürzung erklären und buchen.** „Kürzung erklären und buchen“ rechnet je Jahr ein Zwölftel des gesetzlichen Urlaubs je vollem Monat Elternzeit (abgerundet auf halbe Tage), zieht es vom Anspruch ab und druckt die Erklärung an den Beschäftigten; zurücknehmbar (`/console/parental-cut`, `parentalCut`, `parentalCutDays`, `ParentalCutPrint`, § 17 Abs. 1 BEEG).

**D-743 Stillpausen-Erinnerung.** Läuft ihre Schicht vier Stunden ohne Stillpause (höchstens zwei am Tag), zeigt die App einen Hinweis (`nursing.remind`, § 7 Abs. 2 MuSchG).

**D-744 Tatsächliche Geburt.** Der Tag der Geburt verschiebt die Schutzfrist; kam das Kind früher, verlängert sie sich um die fehlenden Tage davor, höchstens sechs Wochen; Kündigungsschutz vier Monate ab der Geburt (`delivered`, `birthDay`, `birthEnd`, § 3 Abs. 2 Satz 3 MuSchG).

**D-745 Unterweisung Jugendlicher aus der Fahrerkarte.** „Unterweisung schicken“ sendet einem Fahrer unter 18 die Vorlage als wichtige Nachricht mit Bestätigung; die Bestätigung zählt als halbjährliche Unterweisung (`/console/youth-instruction`, `YOUTH_INSTRUCTION_TEXT`, § 29 JArbSchG).

**D-746 Zeugnistexte anpassen.** Mit Note zeigt die Fahrerkarte die Sätze zu Leistung und Verhalten zum Ändern vor dem Druck (`referenceTexts`).

**D-747 Lohnsteuerbescheinigung zum Jahresende.** Vom 1. Dezember bis Ende Februar erinnern die Alarm-Handys einmal je ausgeschiedenem Fahrer des Jahres ohne vermerkte Lohnsteuerbescheinigung (`|taxcert|<Jahr>`, § 41b EStG).

**D-748 Blockunterricht aus Kalender.** Eine .ics-Datei der Berufsschule wird zu Blöcken (nahe Termine über das Wochenende verbunden, höchstens 10 je 10 Wochen) (`icsBlocks`).

**D-749 Ersatzruhetag nach Sonntag für alle.** Ist um einen bestätigten Sonntag in zwei Wochen jeder Werktag verplant, nennt die Bestätigung den Hinweis und schlägt eine Schicht zum Freigeben vor; keine Sperre (`sundayRestMissing`, `rest_suggest.law = 'arbzg'`, `rest_hint`, § 11 Abs. 3 ArbZG).

**D-750 Notrufe im Bericht.** Der Tagesbericht speichert die echten Notrufe des Geschäftstags mit Minuten bis zur Quittung, der Wochenbericht nennt Anzahl, quittiert und Median (`data.sos`).

**D-751 Standort nach dem Notruf.** Nach dem Notruf kann der Fahrer seinen Standort 15 Minuten lang jede Minute teilen (Häkchen); Konsole und Alarm-Handy zeigen den letzten (`/driver/sos-pos`, `track`, `SOS_TRACK_MS`).

**D-752 Neues Fahrzeug, neue Gefährdungsbeurteilung.** Die Beurteilung für Jugendliche merkt sich das Fahrzeug; fährt er ein anderes, zeigt die Prüfung sie offen und die Alarm-Handys erinnern einmal (`youthRiskVehicle`, `|yriskveh|`, § 28a JArbSchG).

**D-753 BEM-Termin per Nachricht.** Datum und Uhrzeit gehen als Nachricht mit „Termin passt / Anderer Termin / Kein BEM“ an den Fahrer, mit dem Hinweis auf Freiwilligkeit und Vertrauensperson (§ 167 Abs. 2 SGB IX).

**D-754 Erstattungssatz je Kasse.** Krankenkasse je Fahrer und der U1-Satz je Kasse (40–100 %); die U1/U2-Liste und die Fälle rechnen die Erstattung, U2 immer voll (`kasse`, `/console/u-rates`, `uRates`, `refund_cents`).

**D-755 Vorbestellung bei „geschlossen“.** Lehnt die API mit `closed` ab, merkt die Kasse die Bestellung für `next_open` und sendet sie dann selbst; die Seite muss offen bleiben.


**D-756 Schutzfrist bis zum Ende der Woche.** Die Schutzfrist nach der Geburt endet mit dem letzten Tag der achten bzw. zwölften Woche (56/84 Tage nach dem Tag der Geburt, `afterBirthDays`); Kündigungsschutz und Listen rechnen damit (§ 3 Abs. 2 MuSchG).

**D-757 Fehlgeburt in der U2-Liste.** Die Schutzfrist nach einer Fehlgeburt steht in U2 als eigene Art und im Antrag als „Schutzfrist nach Fehlgeburt“ (`kind: 'miscarriage'`, § 3 Abs. 5 MuSchG).

**D-758 Unfallanzeige.** Ist ein Fahrer nach einem echten Notruf mehr als drei Tage krank, erinnern die Alarm-Handys einmal an die Unfallanzeige und die Prüfung zeigt sie offen (`accidentDue`, `|accident|<Tag>`, § 193 SGB VII).

**D-759 Teilzeit in Elternzeit.** Stunden je Woche bei uns in der Elternzeit: dann keine Abwesenheit, keine Urlaubskürzung (409 `part_time`), und die Bestätigung nennt Wochen über dem Vereinbarten mit der 32-Stunden-Grenze (`parentalWeekMin`, § 15 Abs. 4, § 17 Abs. 1 Satz 2 BEEG).

**D-760 Resturlaub nach Mutterschutz und Elternzeit.** Fiel die Schutzfrist oder Elternzeit ins Jahr, bleibt der Rest bis Ende des Folgejahres nach ihrem Ende; keine Verfallserinnerung zum 31.03. (`carryKeepUntil`, `carry_until`, § 24 MuSchG, § 17 Abs. 2 BEEG).

**D-761 Totgeburt.** Häkchen neben dem Tag der Geburt; ab der dritten Woche danach fragt die Bestätigung nach ihrem ausdrücklichen Verlangen und dem ärztlichen Zeugnis statt zu sperren (`stillbirth`, § 3 Abs. 4 MuSchG).

**D-762 Zuschuss zum Mutterschaftsgeld aus dem Netto.** Das Netto der drei abgerechneten Monate vor der Schutzfrist rechnet den Zuschuss je Kalendertag über 13 €; U2 nennt ihn als echte Zahl (`motherNetBase`, `netBaseMonths`, `motherSupplementDay`, § 20 MuSchG).

**D-763 Elternzeitbescheinigung.** Die Fahrerkarte druckt die Abschnitte der Elternzeit mit dem Tag des Verlangens und der Teilzeit (`ParentalCertPrint`, § 16 Abs. 1 Satz 8 BEEG).

**D-764 BEM-Antwort übernommen.** Eine Einladung zum BEM trägt die Art; „Termin passt“ bzw. „Kein BEM“ wird als Zustimmung oder Ablehnung in die BEM-Runde geschrieben (`kind: 'bem'`).

**D-765 Pausen unter 18.** Bestätigte Schichten Jugendlicher nennen die Pause (30 min spätestens nach 4,5 h) und die Schichtzeit von höchstens 10 h (`youth_break_hint`, §§ 11, 12 JArbSchG).

**D-766 Ersatzruhetag für Feiertage.** Wie beim Sonntag: Arbeit an einem Feiertag auf einem Werktag braucht einen freien Werktag in den acht Wochen um ihn; Hinweis und Vorschlag, keine Sperre (`holidayRestMissing`, § 11 Abs. 3 ArbZG).

**D-767 Kündigungsschutz-Liste.** Der Plan zeigt, wer bis wann nicht gekündigt werden darf: Schwangerschaft, nach der Geburt oder Fehlgeburt, Elternzeit (`protected`, `dismissalWhy`, § 17 MuSchG, § 18 BEEG).

**D-768 Stillpause als Push.** Der Hinweis aus D-743 kommt auch als Push aufs Handy, einmal je Abschnitt (`nursingDueSince`, `nursingPushed`, § 7 Abs. 2 MuSchG).

**D-769 Notruf-Probe.** Hat der Fahrer 30 Tage nicht geprobt und heute eine Schicht, schlägt die App einen Probe-Alarm vor (`sos_probe_due`, `sosProbeAt`).

**D-770 Unterweisung je Fahrzeug.** Die Vorlage für Jugendliche bekommt einen Satz zum zugeordneten Fahrzeug (`youthInstructionText`, § 29 JArbSchG).

**D-771 Zwischenzeugnis.** Vor der Elternzeit druckt die Fahrerkarte ein Zwischenzeugnis im Präsens ohne Austritt (`ReferencePrint interim`).

**D-772 U1 mit Arbeitgeberanteilen.** Je Kasse ein Pauschsatz für die Arbeitgeberanteile, wenn die Satzung sie miterstattet; die U1-Erstattung rechnet ihn mit (`sv_pct`, `u_sv`).

**D-773 Vorbestellung beim Server.** `preorder: true` bei geschlossenem Restaurant speichert die Bestellung (202 `preordered`) und die Function stellt sie zur Öffnung selbst in die Disposition; die Kasse muss nicht offen bleiben (`ops.preorders`, `flushPreorders`).

**D-774 Notrufe im Jahreskonto.** Das Jahreskonto nennt Notrufe, quittierte, Minuten bis zur Quittung und Proben (`sosYear`, `year-account.sos`).

**D-775 Austrittspapiere an den Fahrer.** Wird eine Unterlage zum Austritt als übergeben vermerkt, bekommt der Fahrer eine Nachricht mit Push (`exitDocs`).

**D-776 Austritt im Kündigungsschutz.** Ein neuer Austrittstag bei Schwangerschaft, nach Entbindung oder Fehlgeburt oder in der Elternzeit gibt 409 `protected`; gespeichert wird er nur mit Grund: sie kündigt selbst bzw. Aufhebungsvertrag (`own`) oder Zulässigkeitserklärung der Behörde (`authority`) (`exit_ok`, § 17 Abs. 2 MuSchG, § 18 Abs. 1 BEEG).

**D-777 Unfallanzeige vorbereiten.** Die Prüfung nennt die Frist (sechs Tage nach Beginn der Krankmeldung, `accidentReportBy`), druckt die Angaben (Notruf mit Zeit und Ort, AU, Angabe des Fahrers, `AccidentPrint`) und vermerkt die erstattete Anzeige (`/console/accident-filed`, `accidentFiled`); danach keine Erinnerung mehr (§ 193 Abs. 4 SGB VII).

**D-778 Arbeitsunfall? in der Fahrer-App.** Nach einem echten Notruf fragt die App einmal; „Ja“ zeigt den Weg zum Durchgangsarzt mit Link zur DGUV-Suche und meldet es der Disposition, „Nein“ beendet die Unfall-Erinnerung (`/driver/accident`, `accident_ask`, `accidentAnswer`).

**D-779 Teilzeit in Elternzeit im Monatsschnitt.** Die Bestätigung rechnet den Monat (Tagesberichte bis gestern, Schichten ab heute) auf die Woche um; über 32 h fragt sie mit „trotzdem“ (`monthWeekAvgMin`, § 15 Abs. 4 BEEG).

**D-780 Später Antrag beim Speichern.** Fehlen beim Antrag auf Elternzeit die 7 bzw. 13 Wochen, sagt es schon das Speichern mit dem frühesten Beginn (`parentalLate`, `warnings`, § 16 Abs. 1 BEEG); die Prüfung (D-738) nutzt dieselbe Funktion.

**D-781 Antwortfrist für Teilzeit in Elternzeit.** Tag des Teilzeitantrags in der Fahrerkarte; Frist 4 bzw. 8 Wochen, Erinnerung eine Woche vorher, Punkt in der Prüfung (`partTimeAsked`, `partTimeAnswerBy`, `|parttime|`, § 15 Abs. 7 BEEG).

**D-782 Zuschuss in der Lohn-CSV.** Spalte „Zuschuss Mutterschaftsgeld EUR“ der Monats-CSV: Kalendertage der Schutzfristen im Monat mal Tageszuschuss (`supplement` im Plan, Spalte `supplement`, § 20 MuSchG).

**D-783 Vorbestellungen ansehen und zurücknehmen.** In der Konsole mit Inhalt, am Tablet mit Kunde; zurücknehmen dort oder per API (`label`, `/console/preorder-cancel`, `GET /api/v1/preorders`, `POST /api/v1/preorders/cancel`).

**D-784 Bon zur Öffnung.** Mit „Bon beim Annehmen“ druckt das Tablet die Vorbestellungen 5 Minuten vor ihrer Zeit zusammen, je Bestellung einmal (localStorage `liefo-tablet-preprinted`).

**D-785 Webhooks zur Vorbestellung.** `order.preordered` beim Speichern, `order.preorder_cancelled` beim Zurücknehmen, signiert wie die Bestell-Ereignisse (`restaurantEvent`).

**D-786 Ersatzruhetag im Voraus.** „frei geben“ geht auch für einen Werktag ohne Schicht: Abwesenheit, damit niemand ihn einplant oder fragt (`restDays`).

**D-787 Offene Ersatzruhetage.** Liste je Fahrer: Sonntag oder Feiertag ohne freien Werktag, mit letztem Tag und „frei geben“ (`restOpen`, `rest_open`, § 11 Abs. 3 ArbZG).

**D-788 Kopie der Unfallanzeige.** Beim Vermerk auf Wunsch eine Nachricht an den Fahrer, dass seine Kopie bereitliegt; sie steht in „Meine Unterlagen“.

**D-789 Pausen-Push unter 18.** 5 Minuten bevor die Pause spätestens fällig ist, ein Push „Pause“, einmal am Tag (`youthBreakPushed`, § 11 JArbSchG).

**D-790 Andere BEM-Termine.** „Anderer Termin“ öffnet in der App zwei Termin-Felder; die Fahrerkarte zeigt die Vorschläge zum Übernehmen, ein neuer Termin räumt sie ab (`proposals`, `bemProposals`, `bem_proposals`).

**D-791 Zwischenzeugnis jederzeit.** Der Knopf steht bei jedem Fahrer ohne Austritt, nicht nur vor der Elternzeit.

**D-792 Notruf-Proben überfällig.** Liste der Fahrer mit Schicht in 7 Tagen ohne Probe seit 30 Tagen, „alle erinnern“ per Push, je Fahrer höchstens einmal am Tag (`probe_overdue`, `/console/probe-remind`).

**D-793 Zuschuss im Jahreskonto.** Die Jahreskonten (D-588) gab es schon als CSV; neu ist der Zuschuss zum Mutterschaftsgeld je Monat (`supplement_cents`, `supplementMonth`).

**D-794 Netto aus der Lohnbüro-CSV.** Eine CSV mit Monat und Netto füllt die drei Monate für den Zuschuss (`parseNetCsv`).

**D-795 Meine Unterlagen.** Die Fahrer-App listet übergebene Papiere (D-723) und gedruckte Bescheinigungen, Zwischenzeugnisse und die Kopie der Unfallanzeige mit Datum (`/console/paper-handed`, `papers`, `PAPER_NAMES`).

**D-796 Schwangerschaft nach der Kündigung.** Wird eine Schwangerschaft binnen zwei Wochen nach der eingetragenen Kündigung erfasst, warnt die Konsole: die Kündigung ist unwirksam (`exitNoticeDay`, § 17 Abs. 1 MuSchG).

**D-797 Beide Zulässigkeitserklärungen.** Schützen MuSchG und BEEG zugleich, reicht eine Erklärung nicht; der 409 nennt die Gesetze, der Knopf heißt dann „beide Zulässigkeitserklärungen liegen vor“ (`exitOkLaws`, `protectLaws`).

**D-798 Antrag auf Zulässigkeitserklärung.** Druckvorlage vor der Kündigung: in Baden-Württemberg das Regierungspräsidium, sobald der Mutterschutz greift (dann für beide Anträge), für die Elternzeit allein der KVJS; gebührenpflichtig (`DismissalRequestPrint`, `dismissalOffice`).

**D-799 Betriebsrat in der Unfallanzeige.** Beim Vermerk der Name des mitunterzeichnenden Betriebsratsmitglieds oder leer für „kein Betriebsrat“ (`accidentMeta.council`, § 193 Abs. 5 SGB VII).

**D-800 Durchschrift an die Arbeitsschutzbehörde.** Häkchen beim Vermerk, steht im Prüfpunkt (`accidentMeta.authority`, § 193 Abs. 7 SGB VII).

**D-801 Kopie auf Wunsch.** Nach „Ja, Arbeitsunfall“ sagt die App, dass er eine Kopie verlangen kann, und „Kopie anfordern“ meldet es; die Konsole zeigt „(verlangt)“ (`copy`, `copy_asked`, § 193 Abs. 4 SGB VII).

**D-802 Teilzeit schriftlich ablehnen.** Druckvorlage mit Gründen und Frist, Tag der Ablehnung in der Fahrerkarte; danach keine Erinnerung mehr, der Prüfpunkt ist erledigt (`PartTimeRefusalPrint`, `partTimeRefused`).

**D-803 Anspruch auf Teilzeit prüfen.** Mehr als 15 Beschäftigte (Fahrer laut Berichten und Wünschen, 0 heißt unbekannt), mehr als 6 Monate im Betrieb, 15 bis 32 Stunden, mindestens 2 Monate; fehlt etwas, sagt die Warnung „kein Anspruch“, die Ablehnung nennt es (`partTimeClaimGaps`, `staffCount`, § 15 Abs. 7 BEEG).

**D-804 Pausenfenster unter 18.** Frühestens 1 Stunde nach Beginn, spätestens nach 4,5 Stunden und 1 Stunde vor Ende; Hinweis bei der Bestätigung, Erinnerung 30 Minuten vor dem Ende des Fensters (`youthBreakWindow`, § 11 Abs. 2 JArbSchG).

**D-805 Kurze Pausen zählen nicht.** Unter 18 warnt „Pause beenden“ vor 15 Minuten, „Trotzdem beenden“ geht (`youth` in den Wünschen).

**D-806 Pause aus dem Push.** Der Push trägt „Pause beginnen“ (`&break=N`): frei → Pause startet, auf Tour → Hinweis; 10 Minuten nach dem Fenster ohne Pause ein ruhiger Alarm an die Disposition, einmal am Tag (`youthBreakAlarm`).

**D-807 Vorbestellung zur Wunschzeit.** `preorder_at` an `POST /api/v1/orders`: 10 Minuten bis 7 Tage voraus, zur Öffnungszeit, sonst 409 `closed` (`openAtMinute`, `berlinMin`).

**D-808 Zeit ändern.** Am Tablet je Vorbestellung eine Uhrzeit mit „Zeit ändern“, per API `POST /api/v1/preorders/update`, Webhook `order.preorder_updated` (`berlinIso`).

**D-809 Vorbestellungen im Bedarf.** Je Stunde mit Vorbestellungen mindestens eine Fahrerin je drei; die Woche zeigt die Zahl je Tag (`preorderNeed`, `preorders`).

**D-810 Empfang bestätigen.** „Erhalten“ je Papier in „Meine Unterlagen“; die Prüfung zeigt „erhalten am“ oder „noch nicht bestätigt“ (`/driver/paper-received`, `papersReceived`).

**D-811 Ersatzruhetage in der App.** Gegebene freie Tage und offene Ansprüche mit letztem Tag (`rest_days`).

**D-812 Netto fehlt.** Drei Wochen vor der Schutzfrist erinnert die Konsole, wenn das Netto der drei Monate für den Zuschuss fehlt (`netbase`-Erinnerung).

**D-813 Unfälle des Jahres.** Notrufe mit Arbeitsunfall, erstattete Anzeigen und Krankentage danach als Grundlage der Gefährdungsbeurteilung; im Jahreskonto die Zahl (`/console/accidents`, `sos.accidents`).

**D-814 Anlass des Zwischenzeugnisses.** Elternzeit, Wechsel der Vorgesetzten oder eigener Wunsch: im Schlusssatz und im Vermerk (`INTERIM_REASONS`, `note`).

**D-815 BG-Summen.** CSV mit Arbeitsentgelt (Verdienst und Aufstockung, ohne Trinkgeld und Zuschuss) und Arbeitsstunden je Fahrer und gesamt für den Lohnnachweis (`bgSummaryCsv`).

## Durchsicht des ganzen Produkts (17.12.2026)

Keine neuen Funktionen, sondern Fehler und Bedienung. Eigene Nummern (R-…), damit die vorgeschlagenen D-816 bis D-835 frei bleiben.

**R-01 Seitenleiste scrollt selbst.** Am Desktop scrollte im Reiter „Live“ die ganze Seite: die Karte verschwand, links blieb eine leere Fläche, der Inhalt hing in 400 px. Jetzt scrollt `.side`, die Reiter bleiben oben stehen.

**R-02 Breite Ansicht.** Im Reiter „Live“ bekommt die Seitenleiste bis 900 px, die Karte behält einen Streifen; „⇥ schmal“ stellt zurück (localStorage `liefo-side-wide`). Die Stundentabelle nimmt die volle Breite, damit die Fahrerkarte nicht so schmal bleibt wie ihre Spalten.

**R-03 Sprungmarken.** Eine Zeile mit den Abschnitten des Reiters „Live“ (`SectionNav`, liest die Überschriften), weil der Schichtplan fünf Bildschirme tief lag.

**R-04 Handy-Breite.** Konsole, Kasse, Fahrer-App und Tablet-Anmeldung liefen bei 320 bis 390 px über den Rand (Strategie-Auswahl, Reiter, Kassen-Formular, „Abmelden“). e2e `layout.spec.ts` prüft alle Seiten bei 390 und 320 px.

**R-05 Größere Knöpfe auf Touch-Geräten.** `.btn.small` war 23 px hoch; bei `pointer: coarse` jetzt mindestens 36 px (Fahrer-App, Tablet, Restaurant).

**R-06 Zeiten immer in Berliner Zeit.** Acht Stellen in Konsole und Alarm-Seite zeigten die Zeit des Geräts (Code gültig bis, Key seit, Webhook-Eingang, Sicherung, Stand der Alarm-Seite); die BEM-Terminvorschläge des Fahrers wurden in Gerätezeit gelesen. Alles auf `Europe/Berlin`.

**R-07 Keine Interna in 500-Antworten.** Öffentliche Routen (Fahrer, Kunde, Kasse) bekommen bei einem unerwarteten Fehler nur noch einen allgemeinen Text; die Ursache sieht weiter die gekoppelte Konsole und das Log.

**R-08 Cache der App begrenzt.** Der Service Worker behielt jede je geladene Datei unter `assets/`; nach vielen Deploys wuchs der Speicher auf den Fahrer-Handys. Jetzt höchstens 60, die ältesten fallen beim Öffnen heraus.

**R-09 API-Doku vollständig.** `GET /api/v1/preorders`, `POST /api/v1/preorders/cancel`, `/update`, `GET /api/v1/week` und die Felder `preorder`/`preorder_at` fehlten in `api/openapi.yaml`.

**R-10 Bedienung ohne Maus und Screenreader.** Die Reiter der Konsole sind `role="tab"` mit `aria-selected`, Bestell- und Fahrerzeilen per Tab und Enter erreichbar, zwei Felder ohne Namen haben einen.

**R-11 Kleinigkeiten.** Hinweis in der leeren Bestellliste der Demo, deutsche Kommas bei Preisen der Kasse, km im Angebot und Minuten im Stresstest, Logo auf der Startseite nicht mehr gequetscht, Links zur Live-Konsole und zum Alarm-Handy auf der Startseite, „Zur Startseite“ bei der Tablet-Anmeldung, Seitenbeschreibung im HTML.

**R-12 KPI-Seite am Handy.** Mit dem Verlauf über 93 Commits war die Seite 440 px breit: die Diagramm-Spalten verlangten mindestens 420 px, die Tabelle hatte keinen eigenen Scrollbereich. Raster mit `minmax(min(…, 100%), 1fr)`, Tabelle in `.table-scroll`; der Layout-Test nutzt Benchmark und Verlauf als Fixture (lokal fehlen beide Dateien, deshalb fiel es erst in CI auf).

## Nachtlauf 21./22.12.2026: D-836 bis D-935

Die 100 Punkte aus `NACHT-D836-D935.md` (Projekt-Doku), in Blöcken zu 20. Was das Verhalten für Kunden oder Restaurants ändert, ist aus, bis es jemand einschaltet. Keine Migration: neue Felder liegen in den `data`-jsonb-Zeilen oder im `engine_state`.

### Block 1: Disposition und Engine (D-836 bis D-855)

**D-836 Tastenkürzel.** J/K nächste und vorige Bestellung der sichtbaren Liste, Z Fahrerauswahl der manuellen Zuweisung, / Suche, 1–5 Reiter, Esc schließt, ? zeigt die Liste. Nicht, solange in einem Feld getippt wird.

**D-837 Suche im Kopf.** Bestellnummer, Kundenname, Straße, Vorname des Fahrers; Groß- und Kleinschreibung, Umlaute und ß egal, mehrere Wörter müssen alle passen. Findet auch abgeschlossene Bestellungen.

**D-838 Filter.** Verspätet, ohne Fahrer, Fahrer am Tresen, nicht angenommen, ein Restaurant; mehrere zugleich. Bleiben bis zum Neuladen.

**D-839 Ampel.** Je Bestellung grün (ETA vor der Zusage), gelb (bis 5 min danach), rot (mehr); „kritisch zuerst“ sortiert nach Minuten hinter der Zusage. Das Detail nennt die Minuten.

**D-840 Rückgängig.** 30 s nach „Anbieten“ oder „Sperren“: das Angebot geht an den vorigen Fahrer zurück oder die Bestellung zurück in die automatische Disposition (`releaseOrder`, nur vor der Abholung); die Sperre wird aufgehoben.

**D-841 Vorschau.** Sobald ein Fahrer gewählt ist: Abholung und Übergabe mit ihm (`previewAssign`, günstigste Einfügestelle in seine Tour), Abstand zur jetzigen ETA, Minuten nach der Zusage und welche Bestellungen seiner Tour wie viel später kommen. Liest nur.

**D-842 Interne Notiz.** Bis 280 Zeichen je Bestellung, im Verlauf, in der Fahrer-App am Stopp. Die Live-Tracking-Antwort lässt Notiz und ihre Verlaufseinträge weg; die Kunden-Seite der Demo zeigt sie nicht.

**D-843 Heatmap.** Kundenorte der Bestellungen der letzten 7 Tage, alle oder eine Stunde des Tages, als Ebene unter der Karte. Nur auf der WebGL-Karte; die Raster-Karte ohne Grafikbeschleunigung bleibt ohne.

**D-844 Spuren.** Weg jedes Fahrers der letzten 15 min, gestrichelt in seiner Tour-Farbe. Die Positionen gehen nie in den Spiegel (Bandbreite), deshalb fragt die Karte sie alle 5 s bei der Engine ab (`trails`, ein Punkt je Minute).

**D-845 Was wäre wenn.** In der Prognose +1 bis +5 Fahrer oder ein Restaurant pausiert; die Tabelle rechnet neu und sagt „nur angenommen“. `forecast(store, now, { extraDrivers, pausedRestaurantIds })`.

**D-846 Zusage aus P80.** `promiseMinutes`: bisher Zubereitung + Wege + fester Puffer 6 min; P80 ersetzt den Puffer durch 0,84 × Streuung von Küche, Abholung und Fahrt (mindestens 2 min). Ruhige Küchen sagen früher zu, schwankende später. Schalter für die simulierten Restaurants (aus); die Kasse schlägt beides vor.

**D-847 Benchmark-Kennzahlen.** `promiseKeptShare`: pünktlich zugestellt von allen nicht stornierten Bestellungen (die bisherige Pünktlichkeit zählt nur zugestellte); `emptyKmPerOrder`: Leer-km je zugestelltem Auftrag. Alte Berichte ohne die Felder zeigen „–“.

**D-848 Fairness nach Verdienst.** Schalter: der Fairness-Term rechnet mit dem Verdienst der Schicht (Aufträge, km, Trinkgeld), umgerechnet in Aufträge zu 3,50 €, statt mit der Zahl der Aufträge. Aus.

**D-849 Wartezeit je Küche.** `Restaurant.maxFoodWaitMin` (3–30 min) ersetzt für diese Küche die globale Grenze; im Reiter „Regeln“ unter den harten Grenzen.

**D-850 Große Bestellungen.** `largeOrderVehicles`: L nur auf diesen Fahrzeugtypen. Die Demo kennt kein Lastenrad; das E-Bike (6 Einheiten) steht dafür. Leer: wie bisher.

**D-851 Richtung Feierabend.** `homewardMin`: in den letzten N Minuten der Schicht endet eine Tour höchstens 1,5 km weiter vom Zuhause, als der Fahrer gerade ist. Aus.

**D-852 Szenarien.** Benchmark mit Regen (+30 % Bestellungen, alle Fahrzeuge 15 % langsamer), Ausfall (beliebtestes Restaurant 45 min nach Beginn eine Stunde zu) und doppelter Spitze. Der Deploy rechnet greedy und optimized (`--scenarios`, `benchmark-scenarios.json`), die KPI-Seite zeigt die Tabelle.

**D-853 Tag nachspielen.** Im Reiter „Lage“: die Bestellungen von heute mit Ort, Größe und echter Küchenzeit (`Arrival.replay`) noch einmal mit allen drei Strategien, in einem eigenen Worker, neben den echten Zahlen. Flotte und Wege sind die der Demo; Bestellungen unbekannter Restaurants fallen heraus und werden gezählt.

**D-854 Warum dieser Fahrer, kurz.** Über der Kandidatentabelle eine Zeile: gewählt mit Kosten, die drei nächsten mit Abstand.

**D-855 Lieferfenster.** `delivery_window {from, to}`, 10–120 min breit: Zusage ist `to`, übergeben wird nicht vor `from` (ETA, Tourplanung, simulierte Fahrer warten), angeboten wird die Bestellung erst 25 min vor `from`. Öffnet das Fenster mehr als 90 min voraus, hält der Live-Server sie als Vorbestellung und schickt sie 45 min vorher; die Demo antwortet dann 422 `window_too_far`. Tablet, Restaurant-Seite, Tracking, Fahrer-App und API-Antwort zeigen das Fenster.

Benchmark über die Seeds 42, 7, 3, 11 mit Straßengraph, greedy und optimized: alle Kennzahlen gleich wie vorher (Schalter aus).

### Block 2: Fahrer-App, Tablet und Kasse (D-856 bis D-875)

**D-856 Navigation je Stopp.** Einstellung „Navigation“: Google Maps, Apple Karten oder OpenStreetMap als großer erster Knopf, dazu Rad, Auto, zu Fuß oder „wie Fahrzeug“. Apple kennt in Links keine Radrouten, dort gilt zu Fuß. OsmAnd bleibt als vierter Link.

**D-857 Nur der nächste Schritt.** Schalter in den Einstellungen: die Tour zeigt nur den aktuellen Stopp, größer; „Am Restaurant“ und „Beim Kunden“ werden zum Wisch-Regler (Range-Input, löst bei 95 % aus), damit Handschuh oder Bodenwelle nichts auslösen. Die großen Knöpfe von D-315 bleiben eigener Schalter.

**D-858 Dunkelmodus.** „wie das Handy“ (prefers-color-scheme), hell oder dunkel; nur die Fahrer-App.

**D-859 Ansage.** Schalter, aus: beim Wechsel des Stopps sagt das Handy „Abholen bei …“ oder „Zustellen an …“ in der App-Sprache (Web Speech API).

**D-860 Vibration.** Schalter, an: Angebot (wie bisher) und neue interne Notiz der Disposition (D-842) vibrieren; aus: still.

**D-861 Verdienst mit Hochrechnung.** Unter dem Verdienst der Schicht: bei diesem Tempo bis Schichtende etwa … € (ab 15 min Schicht, linear).

**D-862 Problem melden.** Panne, Akku leer, Kontrolle, Unfall, Sonstiges: das offene Angebot wird zurückgezogen, nicht abgeholte Bestellungen gehen zurück in die Disposition (`reportProblem`), der Fahrer bekommt nichts Neues, bis er „Wieder einsatzbereit“ tippt. Was er schon dabei hat, bleibt bei ihm. Konsole: rotes Kennzeichen am Fahrer und Warnung in der Lage.

**D-863 Handy-Akku.** Wo der Browser ihn verrät (Chrome auf Android, nicht iPhone), erst unter 30 % alle 2 min oder bei 5 %-Schritten an die Disposition (`setBattery`), nach dem Laden einmal die Entwarnung; darüber meldet das Handy nichts. Unter 15 % Warnung in der Lage, unter 30 % Kennzeichen am Fahrer.

**D-864 Fahrzeug-Check.** Einmal je Schicht sechs Häkchen (Licht, Bremsen, Reifen, Akku, Box, Handy); nicht Angehaktes geht als Mangel an die Konsole (`recordVehicleCheck`, an der Schicht). Kein Zwang, die Schicht startet auch ohne.

**D-865 Karte fürs Funkloch.** Knopf in den Einstellungen: rund 60 Vektor-Kacheln von OpenFreeMap (Zoom 12–14 um die Restaurants) in den Cache `liefo-tiles-v1`; der Service Worker antwortet daraus, wenn das Netz weg ist. Die Kacheln von openstreetmap.org werden nie im Voraus geladen (deren Nutzungsregeln verbieten das).

**D-866 Ausverkauft.** Am Tablet je Artikel der Karte oder frei eingegeben; `POST /api/v1/restaurant/sold-out`, Bestellungen damit bekommen 409 `sold_out` mit den Artikeln. `GET /api/v1/restaurant` liefert `menu` und `sold_out`.

**D-867 Küchenmonitor.** Schalter am Tablet: offene Bestellungen als Kacheln nach Fertigzeit (bestellt + gesagte Zubereitung) mit Countdown, gelb unter 3 min, rot darüber.

**D-868 Töne.** Je Ereignis (neue Bestellung, Fahrer an der Theke, Fahrer in 3 min) ein Ton aus fünf oder aus, Lautstärke, „Probe“. Ersetzt die festen Töne.

**D-869 Fahrer unterwegs.** Groß im Kopf jeder Karte „🚲 in N min“, grün ab 3 min.

**D-870 Hinweise und Allergene.** `items[].note` (bis 120 Zeichen) und `items[].allergens` (bis 14 Namen) in der API, an der Kasse je Position; Tablet rot, Bon in Großbuchstaben mit Rahmen.

**D-871 Tüten-Etiketten.** „Etiketten“ druckt je Tüte ein Etikett: Tüten-Code, Bestellnummer, Vorname, 1/2, 2/2.

**D-872 Tüten zählen.** Beim Fertigmelden 1–5 Tüten (`ready` mit `bags`); bei mehr als einer hakt der Fahrer „alle mitgenommen“ an, sonst bleibt „Abgeholt“ grau; eine andere Zahl lehnt die Abholung mit `bags_mismatch` ab.

**D-873 Zubereitung je Stunde.** `GET /api/v1/today` liefert `prep_by_hour`: je Stunde der Annahme Zahl, echte Ø Zubereitung und gesagte Ø Zeit; „Heute“ am Tablet zeigt die Tabelle.

**D-874 Wechselgeld.** Kasse: „Kunde zahlt mit“ bei Barzahlung (`cash_given_cents`, weniger als die Positionen: 422 `cash_too_low`); Fahrer-App und Tablet nennen das Wechselgeld, der Bon den Schein.

**D-875 PIN am Tablet.** 4–6 Ziffern, nur ihr SHA-256 im Tablet: Pause, früher schließen und Öffnungszeiten erst nach der PIN, dann 2 min offen. Gilt je Gerät; vergessen: im Browser die Website-Daten löschen und neu anmelden.

### Block 3a: Tracking (D-876 bis D-885)

Was Kunden oder Restaurants anders erleben, ist aus, bis es jemand einschaltet: Sprache nur als Vorschlag, Dunkel und große Schrift per Häkchen, Verspätungs-Hinweis und die neuen Webhooks per Schalter unter „Regeln“. Benchmark über 4 Seeds unverändert.

**D-876 Dunkel, groß, Screenreader.** Zwei Häkchen oben auf der Tracking-Seite, im Browser gemerkt (`liefo-track-prefs`), Standard aus. Ein unsichtbarer `aria-live`-Absatz liest jeden Statuswechsel vor.

**D-877 Englisch, Türkisch, Arabisch.** Deutsch bleibt Standard. Spricht der Browser eine der drei Sprachen, bietet ein Knopf sie an („Show in English?“); die Wahl bleibt im Browser (`liefo-track-lang`). Übersetzt sind Status, ETA, Fahrer, Hinweis, Adresse, Foto, Rückruf, Bewertung und Bestellübersicht; Restaurant, Positionen und Fahrer-Nachrichten bleiben wie sie sind, „Wie war die Lieferung?“, Trinkgeld und Stornieren sind noch deutsch. Arabisch von rechts nach links.

**D-878 Foto vom Ablageort.** Nur bei kontaktloser Lieferung und solange die Bestellung läuft. Live: `POST /track/place-photo` mit dem JPEG/WebP, gespeichert wie ein Zustellfoto unter `place/<sha256>`, höchstens eins je 2 min und Bestellung (429), nach der Aufbewahrungszeit gelöscht. Der Fahrer sieht es am Stopp (`/driver/place-photo` gibt einen kurzen Link nur für Bestellungen seiner Tour), die Disposition in den Details. Demo: im Browser.

**D-879 Trinkgeld an die Kasse.** Mit Schalter „Webhooks an das Restaurant“: `order.tip_pledged` mit `tip_cents`. Es wird nichts abgebucht.

**D-880 Bitte ruf mich an.** Knopf auf der Tracking-Seite, einmal offen je Bestellung. Die Lage zeigt „Kunde bittet um Rückruf“, die Details den Knopf „Angerufen“; der Fahrer erfährt nur, dass die Disposition anruft. Die Nummer bleibt bei der Disposition.

**D-881 Verspätung über 15 min.** Mit Schalter: einmal je Bestellung, wenn die ETA mehr als 15 min nach der Zusage liegt. Hinweis auf der Tracking-Seite, Push an Kunden mit Benachrichtigung, Webhook `order.late` mit `late_min` und neuer ETA.

**D-882 Bewertung.** Nach der Zustellung 1–5 Sterne fürs Restaurant und für den Fahrer getrennt, Text bis 500 Zeichen, einmal und binnen 24 h. Die Disposition sieht alles; der Webhook `order.reviewed` (mit Schalter) trägt nur die Restaurant-Sterne und den Text.

**D-883 Fortschritt im Push.** Abgeholt ▰▱▱, gleich da ▰▰▱ (ETA höchstens 150 s, einmal), vor der Tür ▰▰▰. Nur für Kunden, die „Benachrichtigen, wenn der Fahrer kommt“ eingeschaltet haben.

**D-884 Adresse korrigieren.** Bis das Restaurant annimmt: Adresstext und Punkt, mit Pfeilen in 20-m-Schritten oder dem eigenen Standort, höchstens 150 m vom alten Punkt (Preis, Gebiet und Dispatch bleiben richtig). Die ETA wird neu gerechnet, die Disposition sieht „Adresse vom Kunden korrigiert“.

**D-885 Nach 2 h nur Zusammenfassung.** Zwei Stunden nach der Zustellung zeigt der Link nur noch Status, Positionen und Summe: keine Karte, kein Fahrer, keine Nachrichten, kein Kundenpunkt. Der Server liefert dann auch nichts davon aus. Das ist die eine Änderung, die ohne Schalter gilt, weil sie nur Daten weglässt.
