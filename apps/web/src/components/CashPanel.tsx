import { useState } from 'react';
import { useBridge, type CashDay } from '../live/bridge';
import { useMirror } from '../state/mirror';
import { euro, parseEuro } from '../ui/format';
import { cashByDriver } from '../ui/settlement';

/**
 * Cash per driver today (D-123): taken for orders paid on delivery (from the live day), handed to the dispatcher
 * (stored by the function), and what is still out. The dispatcher enters the counted amount.
 */
export function CashPanel() {
  const b = useBridge();
  const collected = useMirror((m) => cashByDriver(m.store), []);
  const names = useMirror((m) => new Map(m.store.all('drivers').map((d) => [d.id, d.firstName])), []);
  const [cash, setCash] = useState<CashDay | null>(null);
  const [amount, setAmount] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const apply = (r: CashDay | { error: string }) => {
    if ('error' in r) setMsg(r.error);
    else {
      setCash(r);
      // after a handover the driver gets a receipt by push (D-134)
      setMsg(r.receipt ? (r.receipt.sent ? 'Quittung an den Fahrer geschickt.' : 'Gespeichert; keine Quittung zugestellt (Benachrichtigungen aus?).') : '');
    }
  };
  const handed = new Map<string, number>();
  for (const h of cash?.handovers ?? []) handed.set(h.driver_id, (handed.get(h.driver_id) ?? 0) + h.cents);
  const ids = [...new Set([...collected.keys(), ...handed.keys()])].sort((a, c) => (names.get(a) ?? a).localeCompare(names.get(c) ?? c, 'de'));
  return (
    <>
      <h4>Bargeld der Fahrer</h4>
      <p className="muted small">Bar bezahlte Bestellungen, die heute zugestellt wurden, gegen das, was die Fahrer abgegeben haben. Den gezählten Betrag eintragen; ein negativer Betrag korrigiert eine Eingabe.</p>
      <button className="btn small" onClick={() => void b.cash().then(apply)} data-testid="cash-load">
        Bargeld laden
      </button>
      {cash && ids.length === 0 && <p className="muted small">Heute noch keine Barzahlung.</p>}
      {cash && ids.length > 0 && (
        <table className="keys small" data-testid="cash">
          <thead>
            <tr>
              <th>Fahrer</th>
              <th>kassiert</th>
              <th>abgegeben</th>
              <th>offen</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const open = (collected.get(id) ?? 0) - (handed.get(id) ?? 0);
              const value = amount[id] ?? (open > 0 ? (open / 100).toFixed(2).replace('.', ',') : '');
              const cents = parseEuro(value);
              return (
                <tr key={id} data-testid="cash-row">
                  <td>{names.get(id) ?? id}</td>
                  <td>{euro(collected.get(id) ?? 0)}</td>
                  <td>{euro(handed.get(id) ?? 0)}</td>
                  <td className={open !== 0 ? 'gap' : ''}>{euro(open)}</td>
                  <td>
                    <input className="cash-input" value={value} onChange={(e) => setAmount((a) => ({ ...a, [id]: e.target.value }))} aria-label={`Betrag ${names.get(id) ?? id}`} inputMode="decimal" />{' '}
                    <button
                      className="btn small"
                      disabled={cents === null || cents === 0}
                      onClick={() => {
                        setAmount(({ [id]: _typed, ...rest }) => rest);
                        void b.cashHandover(id, cents as number).then(apply);
                      }}
                      data-testid="cash-handover"
                    >
                      Abgegeben
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {msg && (
        <p className={/^(Quittung|Gespeichert)/.test(msg) ? 'muted small' : 'err small'} data-testid="cash-msg">
          {msg}
        </p>
      )}
    </>
  );
}
