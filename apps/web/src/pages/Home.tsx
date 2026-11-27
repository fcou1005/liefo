import { useMirror } from '../state/mirror';

const ROLES = [
  { href: '#/dispatch', title: 'Dispatcher-Konsole', text: 'Karte, Bündel, KPIs, Simulator-Steuerung und „Warum dieser Fahrer?“', ready: true },
  { href: '#/driver', title: 'Fahrer-App (PWA)', text: 'PIN-Login (1001–1015), Angebote mit 45-s-Countdown, Stoppliste, Navi-Links, Zustellcode', ready: true },
  { href: '#/restaurant/rst_burgerwerk', title: 'Restaurant-Dashboard', text: 'Bestellungen annehmen, Zubereitungszeit, Fertigmeldung, Fahrer-ETA, Webhook-Log', ready: true },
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
          <p>Prototyp einer Liefer-Dispatch-Plattform: Restaurant → Logistikfirma → Fahrer. Simulation in Stuttgart mit 8 fiktiven Restaurants und 15 Fahrern.</p>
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
        Die Simulation läuft im Browser (Web Worker), ohne Backend. {orders > 0 ? `${orders} Bestellungen bisher.` : ''} Alle Personen und Restaurants sind fiktiv.{' '}
        <a href="api/">API-Doku (OpenAPI)</a> · <a href="https://github.com/fcou1005/liefo">Quellcode auf GitHub</a>
      </p>
    </div>
  );
}
