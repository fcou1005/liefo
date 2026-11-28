import type { Id } from '@liefo/engine';
import { useState } from 'react';
import { ConfigPanel } from '../components/ConfigPanel';
import { DriverList, Legend } from '../components/DriverPanel';
import { KpiBar } from '../components/KpiBar';
import { LivePanel } from '../components/LivePanel';
import { MapView } from '../components/MapView';
import { OrderDetail, OrderList } from '../components/OrderPanel';
import { SimControls } from '../components/SimControls';
import { useRole } from '../hooks/useRole';
import { useMeta, useMirror } from '../state/mirror';

type Tab = 'orders' | 'drivers' | 'config' | 'live';

export function DispatchPage() {
  const [tab, setTab] = useState<Tab>(() => (/[?&]live=1/.test(location.hash) ? 'live' : 'orders'));
  const live = useMeta()?.live;
  const [orderId, setOrderId] = useState<Id | null>(null);
  const [driverId, setDriverId] = useState<Id | null>(null);
  const [showDone, setShowDone] = useState(false);
  const role = useRole();
  const counts = useMirror((m) => ({
    open: m.store.all('orders').filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)).length,
    drivers: m.store.all('drivers').filter((d) => d.status !== 'offline').length,
  }));

  return (
    <div className="dispatch">
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo">L</span> Liefo <span className="muted">Dispatcher</span>
        </a>
        <SimControls />
        <span className={`badge ${role === 'leader' ? 'ok' : 'warn'}`} title="Ein Tab rechnet die Simulation, alle anderen spiegeln sie" data-testid="role">
          {role === 'leader' ? 'rechnet' : 'gespiegelt'}
        </span>
        <nav className="toplinks">
          <a href="#/driver" target="_blank" rel="noreferrer">Fahrer-App</a>
          <a href="#/restaurant/rst_burgerwerk" target="_blank" rel="noreferrer">Restaurant</a>
          <a href="#/pos" target="_blank" rel="noreferrer">Kasse</a>
          <a href="#/kpi">KPIs</a>
        </nav>
      </header>
      <KpiBar />
      <main className="dispatch-main">
        <section className="map-wrap">
          <MapView
            selection={{ driverId, orderId }}
            onSelectDriver={(id) => {
              setDriverId(id);
              setOrderId(null);
              setTab('drivers');
            }}
            onSelectOrder={(id) => {
              setOrderId(id);
              setDriverId(null);
              setTab('orders');
            }}
          />
          <Legend />
        </section>
        <aside className="side">
          <div className="tabs">
            <button className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>
              Bestellungen <span className="count">{counts.open}</span>
            </button>
            <button className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')}>
              Fahrer <span className="count">{counts.drivers}</span>
            </button>
            <button className={tab === 'config' ? 'on' : ''} onClick={() => setTab('config')}>
              Regeln
            </button>
            <button className={tab === 'live' ? 'on' : ''} onClick={() => setTab('live')} data-testid="tab-live">
              Live{live ? ' ●' : ''}
            </button>
          </div>
          {tab === 'orders' && orderId && <OrderDetail id={orderId} onClose={() => setOrderId(null)} />}
          {tab === 'orders' && !orderId && (
            <>
              <label className="toggle pad">
                <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> abgeschlossene zeigen
              </label>
              <OrderList selected={orderId} onSelect={setOrderId} showDone={showDone} />
            </>
          )}
          {tab === 'config' && <ConfigPanel />}
          {tab === 'live' && <LivePanel />}
          {tab === 'drivers' && <DriverList selected={driverId} onSelect={(id) => setDriverId(id === driverId ? null : id)} />}
        </aside>
      </main>
    </div>
  );
}
