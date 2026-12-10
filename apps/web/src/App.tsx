import { Component, lazy, Suspense, type ReactNode } from 'react';
import { HomePage } from './pages/Home';
import { match, useHashPath } from './router';

// each role loads its own code: a driver's phone does not download the dispatcher console (D-67)
const DispatchPage = lazy(() => import('./pages/Dispatch').then((m) => ({ default: m.DispatchPage })));
const DriverPage = lazy(() => import('./pages/Driver').then((m) => ({ default: m.DriverPage })));
const PosPage = lazy(() => import('./pages/Pos').then((m) => ({ default: m.PosPage })));
const KpiPage = lazy(() => import('./pages/Kpi').then((m) => ({ default: m.KpiPage })));
const AdminKeysPage = lazy(() => import('./pages/AdminKeys').then((m) => ({ default: m.AdminKeysPage })));
const RestaurantPage = lazy(() => import('./pages/Restaurant').then((m) => ({ default: m.RestaurantPage })));
const TrackingPage = lazy(() => import('./pages/Tracking').then((m) => ({ default: m.TrackingPage })));
const TabletPage = lazy(() => import('./pages/Tablet').then((m) => ({ default: m.TabletPage })));
const AlarmPage = lazy(() => import('./pages/Alarm').then((m) => ({ default: m.AlarmPage })));
const WeekPage = lazy(() => import('./pages/Week').then((m) => ({ default: m.WeekPage })));

/** A crash in one page shows its message instead of a blank screen. */
class PageError extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="home" data-testid="page-error">
        <h1>Diese Ansicht ist abgestürzt</h1>
        <p className="err">{this.state.error.message.slice(0, 300)}</p>
        <p>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Neu laden
          </button>{' '}
          <a href="#/">Zur Übersicht</a>
        </p>
      </div>
    );
  }
}

const page = (node: ReactNode) => (
  <PageError>
    <Suspense fallback={<p className="pad muted">Lade …</p>}>{node}</Suspense>
  </PageError>
);

export function App() {
  const path = useHashPath();
  if (path === '/') return <HomePage />;
  if (path === '/dispatch') return page(<DispatchPage />);
  if (path === '/driver') return page(<DriverPage />);
  if (path === '/pos') return page(<PosPage />);
  if (path === '/kpi') return page(<KpiPage />);
  if (path === '/tablet') return page(<TabletPage />);
  if (path === '/alarm') return page(<AlarmPage />);
  if (path === '/week') return page(<WeekPage />);
  if (path === '/admin/keys') return page(<AdminKeysPage />);
  const r = match('/restaurant/:id', path);
  if (r) return page(<RestaurantPage id={r.id as string} />);
  const t = match('/t/:token', path);
  if (t) return page(<TrackingPage token={t.token as string} />);
  return (
    <div className="home">
      <h1>Seite nicht gefunden</h1>
      <p>
        Für <code>#{path}</code> gibt es (noch) keine Ansicht. <a href="#/">Zur Übersicht</a>
      </p>
    </div>
  );
}
