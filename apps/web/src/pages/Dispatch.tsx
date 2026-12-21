import type { Id } from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { SHORTCUTS, stepOrder, typing } from '../ui/dispatchTools';
import type { MapOverlays } from '../ui/mapData';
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
const TAB_KEYS: Tab[] = ['situation', 'orders', 'drivers', 'config', 'live'];

const OVERLAY_KEY = 'liefo-map-overlays';
function loadOverlays(): MapOverlays {
  try {
    const v = JSON.parse(localStorage.getItem(OVERLAY_KEY) ?? 'null') as Partial<MapOverlays> | null;
    return { heat: v?.heat === true, heatHour: typeof v?.heatHour === 'number' ? v.heatHour : null, trails: v?.trails === true };
  } catch {
    return { heat: false, heatHour: null, trails: false };
  }
}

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
  // search, keys and map overlays (D-836, D-837, D-843, D-844)
  const [query, setQuery] = useState('');
  const [help, setHelp] = useState(false);
  const [overlays, setOverlaysState] = useState<MapOverlays>(loadOverlays);
  const setOverlays = (o: MapOverlays) => {
    setOverlaysState(o);
    try {
      localStorage.setItem(OVERLAY_KEY, JSON.stringify(o));
    } catch {
      // private mode: holds until the reload
    }
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const keys = useRef({ orderId, tab });
  keys.current = { orderId, tab };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (help) setHelp(false);
        else if (typing(e.target) && e.target === searchRef.current) {
          setQuery('');
          searchRef.current?.blur();
        } else if (!typing(e.target)) setOrderId(null);
        return;
      }
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'j' || k === 'k') {
        const next = stepOrder(keys.current.orderId, k === 'j' ? 1 : -1);
        if (next) {
          setOrderId(next);
          setTab('orders');
        }
      } else if (k === 'z') {
        const sel = document.querySelector<HTMLSelectElement>('[data-testid="manual-dispatch"] select');
        if (sel) {
          e.preventDefault();
          sel.focus();
        }
      } else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === '?') {
        setHelp((h) => !h);
      } else if (/^[1-5]$/.test(e.key)) {
        setTab(TAB_KEYS[Number(e.key) - 1] as Tab);
      } else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [help]);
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
        <input
          ref={searchRef}
          type="search"
          className="top-search"
          placeholder="Suchen: Nummer, Kunde, Straße, Fahrer (/)"
          aria-label="Bestellungen suchen"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value) {
              setTab('orders');
              setOrderId(null);
            }
          }}
          data-testid="top-search"
        />
        <button className="btn small ghost" onClick={() => setHelp(true)} title="Tastenkürzel (?)" aria-label="Tastenkürzel" data-testid="shortcut-help-open">
          ?
        </button>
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
            overlays={overlays}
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
          <div className="map-overlays" data-testid="map-overlays">
            <label>
              <input type="checkbox" checked={overlays.heat} onChange={(e) => setOverlays({ ...overlays, heat: e.target.checked })} data-testid="overlay-heat" /> Nachfrage 7 Tage
            </label>
            {overlays.heat && (
              <select
                value={overlays.heatHour ?? ''}
                onChange={(e) => setOverlays({ ...overlays, heatHour: e.target.value === '' ? null : Number(e.target.value) })}
                aria-label="Stunde der Heatmap"
                data-testid="overlay-heat-hour"
              >
                <option value="">alle Stunden</option>
                {Array.from({ length: 13 }, (_, i) => 11 + i).map((h) => (
                  <option key={h} value={h}>
                    {h}–{h + 1} Uhr
                  </option>
                ))}
              </select>
            )}
            <label>
              <input type="checkbox" checked={overlays.trails} onChange={(e) => setOverlays({ ...overlays, trails: e.target.checked })} data-testid="overlay-trails" /> Spuren 15 min
            </label>
          </div>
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
              <OrderList selected={orderId} onSelect={setOrderId} showDone={showDone} query={query} />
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
      {help && (
        <div className="modal-back" onClick={() => setHelp(false)}>
          <div className="modal small" role="dialog" aria-label="Tastenkürzel" onClick={(e) => e.stopPropagation()} data-testid="shortcut-help">
            <h3>Tastenkürzel</h3>
            <table className="small">
              <tbody>
                {SHORTCUTS.map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn small" onClick={() => setHelp(false)}>
              Schließen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
