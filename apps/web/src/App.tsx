import { AdminKeysPage } from './pages/AdminKeys';
import { DispatchPage } from './pages/Dispatch';
import { DriverPage } from './pages/Driver';
import { HomePage } from './pages/Home';
import { KpiPage } from './pages/Kpi';
import { PosPage } from './pages/Pos';
import { RestaurantPage } from './pages/Restaurant';
import { TrackingPage } from './pages/Tracking';
import { match, useHashPath } from './router';

export function App() {
  const path = useHashPath();
  if (path === '/') return <HomePage />;
  if (path === '/dispatch') return <DispatchPage />;
  if (path === '/driver') return <DriverPage />;
  if (path === '/pos') return <PosPage />;
  if (path === '/kpi') return <KpiPage />;
  if (path === '/admin/keys') return <AdminKeysPage />;
  const r = match('/restaurant/:id', path);
  if (r) return <RestaurantPage id={r.id as string} />;
  const t = match('/t/:token', path);
  if (t) return <TrackingPage token={t.token as string} />;
  return (
    <div className="home">
      <h1>Seite nicht gefunden</h1>
      <p>
        Für <code>#{path}</code> gibt es (noch) keine Ansicht. <a href="#/">Zur Übersicht</a>
      </p>
    </div>
  );
}
