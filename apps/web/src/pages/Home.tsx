import { useMirror } from '../state/mirror';
import { DEMO_DRIVERS, DEMO_PINS } from '../ui/demo';

const ROLES = [
  { href: '#/dispatch', title: 'Dispatcher-Konsole', text: 'Karte, Bündel, KPIs, Lage mit Auslastung und Warnungen, „Warum dieser Fahrer?“, Live-Modus', ready: true },
  { href: '#/tablet', title: 'Restaurant-Tablet (Live)', text: 'Für Restaurants ohne Kasse: mit festem Key anmelden, annehmen mit Countdown, fertig melden, pausieren, Ton bei neuer Bestellung', ready: true },
  { href: '#/driver', title: 'Fahrer-App (PWA)', text: `PIN-Login (${DEMO_PINS}), Angebote mit 45-s-Countdown, Stoppliste, Bon-Check, Zustellcode oder Foto, GPS`, ready: true },
  { href: '#/restaurant/rst_burgerwerk', title: 'Restaurant-Dashboard', text: 'Bestellungen annehmen, Fertigmeldung, wartende Fahrer und Verzug, Bewertungen, Webhook-Log', ready: true },
  { href: '#/pos', title: 'Mock-Kasse', text: 'Bestellung von Hand über den API-Vertrag anlegen, Idempotenz ausprobieren', ready: true },
  { href: '#/kpi', title: 'KPI-Vergleich', text: 'naive vs. greedy vs. optimized aus dem Benchmark (Seed 42, 180 min), Verlauf über die Commits', ready: true },
];

export function HomePage() {
  const orders = useMirror((m) => m.store.count('orders'));
  return (
    <div className="home">
      <header className="home-head">
        <span className="logo big">L</span>
        <div>
          <h1>Liefo</h1>
          <p>Prototyp einer Liefer-Dispatch-Plattform: Restaurant → Logistikfirma → Fahrer. Simulation in Stuttgart mit 8 fiktiven Restaurants und {DEMO_DRIVERS} Fahrern.</p>
        </div>
      </header>
      <div className="cards">
        {ROLES.map((r) =>
          r.ready ? (
            <a key={r.href} className="card" href={r.href}>
              <h2>{r.title}</h2>
              <p>{r.text}</p>
            </a>
          ) : (
            <div key={r.href} className="card disabled" title="folgt in einem späteren Meilenstein">
              <h2>{r.title}</h2>
              <p>{r.text}</p>
              <span className="pill light">folgt</span>
            </div>
          ),
        )}
      </div>
      <p className="muted small">
        Tipp: Ansichten in mehreren Tabs öffnen – ein Tab rechnet, die anderen bleiben synchron. Die Kunden-Tracking-Links (#/t/…) stehen in der Mock-Kasse und im
        Dispatcher bei jeder Bestellung.
      </p>
      <p className="muted small">
        Die Demo läuft im Browser (Web Worker), ohne Backend. {orders > 0 ? `${orders} Bestellungen bisher.` : ''} Der Live-Modus mit echter API, Fahrer-Handys
        und Push startet in der Konsole im Reiter „Live“. Alle Personen und Restaurants sind fiktiv.{' '}
        <a href="#/dispatch?live=1">Live-Konsole</a> · <a href="#/alarm">Alarm-Handy koppeln</a> · <a href="api/">API-Doku (OpenAPI)</a> ·{' '}
        <a href="https://github.com/fcou1005/liefo">Quellcode auf GitHub</a>
      </p>
    </div>
  );
}
