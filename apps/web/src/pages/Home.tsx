import { useMirror } from '../state/mirror';

const ROLES = [
  { href: '#/dispatch', title: 'Dispatcher-Konsole', text: 'Karte, Bündel, KPIs, Simulator-Steuerung und „Warum dieser Fahrer?“', ready: true },
  { href: '#/driver', title: 'Fahrer-App', text: 'PIN-Login, Angebote mit Countdown, Stoppliste, Zustellcode', ready: false },
  { href: '#/restaurant/rst_burgerwerk', title: 'Restaurant-Dashboard', text: 'Bestellungen annehmen, Zubereitungszeit, Fertigmeldung', ready: false },
  { href: '#/pos', title: 'Mock-Kasse', text: 'Bestellung von Hand über den API-Vertrag anlegen', ready: false },
  { href: '#/kpi', title: 'KPI-Vergleich', text: 'naive vs. greedy vs. optimized, Verlauf über die Commits', ready: false },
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
        Die Simulation läuft im Browser (Web Worker), ohne Backend. {orders > 0 ? `${orders} Bestellungen bisher.` : ''} Alle Personen und Restaurants sind fiktiv.{' '}
        <a href="api/">API-Doku (OpenAPI)</a> · <a href="https://github.com/fcou1005/liefo">Quellcode auf GitHub</a>
      </p>
    </div>
  );
}
