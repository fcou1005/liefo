import type { Id } from '@liefo/engine';
import { useEffect, useState } from 'react';
import { ConfigPanel } from '../components/ConfigPanel';
import { DriverList, Legend } from '../components/DriverPanel';
import { KpiBar } from '../components/KpiBar';
import { LivePanel } from '../components/LivePanel';
import { MapView } from '../components/MapView';
import { OrderDetail, OrderList } from '../components/OrderPanel';
import { SectionNav } from '../components/SectionNav';
import { SimControls } from '../components/SimControls';
import { LOAD_LABELS, SituationPanel, useAlerts } from '../components/SituationPanel';
import { useAlarm } from '../ui/alarm';
import { useKeepAwake } from '../ui/wakeLock';
import { useBridgeStatus } from '../live/bridge';
import { useRole } from '../hooks/useRole';
import { useMeta, useMirror } from '../state/mirror';

type Tab = 'situation' | 'orders' | 'drivers' | 'config' | 'live';

export function DispatchPage() {
  const [tab, setTab] = useState<Tab>(() => (/[?&]live=1/.test(location.hash) ? 'live' : 'orders'));
  const meta = useMeta();
  const live = meta?.live;
  const capacity = meta?.capacity;
  const { alerts } = useAlerts();
  const warnings = alerts.filter((a) => a.level === 'warn').length;
  const [orderId, setOrderId] = useState<Id | null>(null);
  const [driverId, setDriverId] = useState<Id | null>(null);
  const [showDone, setShowDone] = useState(false);
  // the Live tab holds the plan, payroll and staff files: it gets the room, the map the rest; remembered when switched off
  const [wideOff, setWideOff] = useState(() => {
    try {
      return localStorage.getItem('liefo-side-wide') === '0';
    } catch {
      return false;
    }
  });
  const wide = tab === 'live' && !wideOff;
  useEffect(() => {
    // the map follows the new width
    const t = setTimeout(() => window.dispatchEvent(new Event('resize')), 0);
    return () => clearTimeout(t);
  }, [wide]);
  const role = useRole();
  useAlarm(alerts, capacity?.level, role === 'leader');
  const bridgeStatus = useBridgeStatus();
  // a console in standby must be awake to take over (D-89), a resting one to wake at 10:30 (D-102)
  useKeepAwake((!!live || bridgeStatus === 'standby' || bridgeStatus === 'rest') && role === 'leader');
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
        {capacity && capacity.level !== 'normal' && (
          <button className={`badge cap ${capacity.level}`} onClick={() => setTab('situation')} data-testid="capacity-badge">
            Auslastung {LOAD_LABELS[capacity.level]} · +{capacity.extraMin} min
          </button>
        )}
        <nav className="toplinks">
          <a href="#/driver" target="_blank" rel="noreferrer">Fahrer-App</a>
          <a href="#/restaurant/rst_burgerwerk" target="_blank" rel="noreferrer">Restaurant</a>
          <a href="#/pos" target="_blank" rel="noreferrer">Kasse</a>
          <a href="#/kpi">KPIs</a>
        </nav>
      </header>
      <KpiBar />
      <main className={`dispatch-main${wide ? ' wide' : ''}`}>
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
          <div className="tabs" role="tablist" aria-label="Ansichten der Konsole">
            <button role="tab" aria-selected={tab === 'situation'} className={tab === 'situation' ? 'on' : ''} onClick={() => setTab('situation')} data-testid="tab-situation">
              Lage {warnings > 0 && <span className="count warn">{warnings}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')} data-testid="tab-orders">
              Bestellungen <span className="count">{counts.open}</span>
            </button>
            <button role="tab" aria-selected={tab === 'drivers'} className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')} data-testid="tab-drivers">
              Fahrer <span className="count">{counts.drivers}</span>
            </button>
            <button role="tab" aria-selected={tab === 'config'} className={tab === 'config' ? 'on' : ''} onClick={() => setTab('config')} data-testid="tab-config">
              Regeln
            </button>
            <button role="tab" aria-selected={tab === 'live'} className={tab === 'live' ? 'on' : ''} onClick={() => setTab('live')} data-testid="tab-live">
              Live{live ? ' ●' : ''}
            </button>
            {tab === 'live' && (
              <button
                type="button"
                className="tab-wide"
                aria-pressed={wide}
                title={wide ? 'Karte wieder groß' : 'Mehr Platz für Schichtplan und Lohn'}
                onClick={() => {
                  setWideOff(!wideOff);
                  try {
                    localStorage.setItem('liefo-side-wide', wideOff ? '1' : '0');
                  } catch {
                    // private mode: the choice holds until the reload
                  }
                }}
                data-testid="side-wide"
              >
                {wide ? '⇥ schmal' : '⇤ breit'}
              </button>
            )}
          </div>
          {tab === 'live' && <SectionNav scope='[data-testid="live-panel"]' label="Abschnitte im Reiter Live" />}
          {tab === 'orders' && orderId && <OrderDetail id={orderId} onClose={() => setOrderId(null)} />}
          {tab === 'orders' && !orderId && (
            <>
              <label className="toggle pad">
                <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> abgeschlossene zeigen
              </label>
              <OrderList selected={orderId} onSelect={setOrderId} showDone={showDone} />
            </>
          )}
          {tab === 'situation' && (
            <SituationPanel
              onOrder={(id) => {
                setOrderId(id);
                setTab('orders');
              }}
              onDriver={(id) => {
                setDriverId(id);
                setTab('drivers');
              }}
            />
          )}
          {tab === 'config' && <ConfigPanel />}
          {tab === 'live' && <LivePanel />}
          {tab === 'drivers' && <DriverList selected={driverId} onSelect={(id) => setDriverId(id === driverId ? null : id)} />}
        </aside>
      </main>
    </div>
  );
}
