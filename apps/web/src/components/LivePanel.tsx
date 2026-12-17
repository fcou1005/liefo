import { RESTAURANTS, toIso } from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { useRole } from '../hooks/useRole';
import { sha256Hex } from '../live/b64';
import { exportSettings, importSettings, SETTINGS_NAMES } from '../ui/consoleSettings';
import { useBridge, type BackupCheck, type BridgeStatus, type ServerRun, type RestoreView, type SetupState, type YearBackupCheck } from '../live/bridge';
import { decryptBackup, encryptBackup, isEncrypted, MIN_PASSWORD } from '../ui/backupCrypto';
import { appUrl, FUNCTION_URL } from '../live/config';
import { callFn } from '../live/http';
import { useMeta, useMirror } from '../state/mirror';
import { Copy } from './Copy';
import { AvailabilityStrip, availabilityText, DayReports, FixedKeys, FunctionHealth, OfflineAlarm, PairAnother, PairWithCode } from './LiveAccess';
import { CashPanel } from './CashPanel';
import { DriverGdpr, ShiftPlan } from './ShiftPlan';
import { setWakeLock, useWakeLockState, wakeLockSupported } from '../ui/wakeLock';
import { LiveTools } from './LiveTools';
import { QrToggle } from './Qr';
import { DEMO_PINS } from '../ui/demo';
import { berlinDay } from '../ui/day';

const STATUS: Record<BridgeStatus, { label: string; cls: string }> = {
  off: { label: 'aus', cls: '' },
  connecting: { label: 'verbindet', cls: 'warn' },
  on: { label: 'live', cls: 'ok' },
  conflict: { label: 'andere Konsole aktiv', cls: 'warn' },
  error: { label: 'Fehler', cls: 'warn' },
  standby: { label: 'Bereitschaft', cls: '' },
  rest: { label: 'Nachtruhe', cls: '' },
};


/** Console side of the live mode (M7): token, start/stop, phone links, API keys, real webhooks. */
export function LivePanel() {
  const b = useBridge();
  const role = useRole();
  const meta = useMeta();
  const [token, setToken] = useState('');
  const [demand, setDemand] = useState(1);
  const [fresh, setFresh] = useState(false);
  const [health, setHealth] = useState<{ console_online: boolean; push_configured: boolean } | 'error' | null>(null);
  // hash of the token this tab really sends, so a 401 can be fixed without another tab (D-40)
  const [tokenHash, setTokenHash] = useState<string | null>(null);
  const stored = b.token;
  useEffect(() => {
    let alive = true;
    if (stored) void sha256Hex(stored).then((h) => alive && setTokenHash(h));
    else setTokenHash(null);
    return () => {
      alive = false;
    };
  }, [stored]);
  const unknownToken = b.status === 'error' && /unauthorized/.test(b.message ?? '');

  useEffect(() => {
    let alive = true;
    void callFn<{ console_online: boolean; push_configured: boolean }>('/health').then((r) => {
      if (alive) setHealth(r.status === 200 ? r.body : 'error');
    });
    return () => {
      alive = false;
    };
  }, [b.status]);

  useEffect(() => {
    // also while off: whether the server console runs is shown here (D-105)
    if (b.token && role === 'leader' && b.status !== 'connecting') void b.loadIntegrationKeys();
  }, [b, b.status, b.token, role]);

  const st = STATUS[b.status];
  const keys = b.keys;
  const driverUrl = `${appUrl()}#/driver?live=1`;
  const burgerKey = keys.rst_burgerwerk;
  const epochMs = meta?.live?.epochMs ?? 0;
  const example =
    burgerKey && meta?.live
      ? `curl -X POST '${FUNCTION_URL}/api/v1/orders' \\
  -H 'X-Api-Key: ${burgerKey}' \\
  -H "Idempotency-Key: $(date +%s)" \\
  -H 'Content-Type: application/json' \\
  -d '{"external_id":"CURL-1","customer":{"name":"Mira Test","phone":"+49 711 0000","address":"Lindenweg 12, 70176 Stuttgart","location":{"lat":48.7705,"lon":9.1615}},"items":[{"name":"Classic Burger","qty":1,"unit_price_cents":1090}],"volume":"S","ordered_at":"${toIso({ epochMs }, meta.now)}","promised_at":"${toIso({ epochMs }, meta.now + 2400)}","est_prep_min":15,"paid":true}'`
      : '';

  return (
    <div className="live-panel pad" data-testid="live-panel">
      <div className="live-head">
        <h3>Live-Modus</h3>
        <span className={`badge ${st.cls}`} data-testid="live-status">
          {st.label}
        </span>
        {b.status === 'on' && <span className="muted small">{b.realtime ? 'Echtzeit verbunden' : 'Abfrage alle 5 s'}</span>}
      </div>
      {b.message && <p className={b.status === 'error' || b.status === 'conflict' ? 'err' : 'muted small'}>{b.message}</p>}
      {role === 'leader' && b.status === 'on' && <SetupChecklist />}
      {b.status === 'on' && <CounterWaits />}
      <p className="muted small">
        Echte Bestell-API, Fahrer-Handys mit Web Push und signierte Webhooks über Supabase. Der Dispatch-Takt läuft in diesem Tab; ist er zu,
        übernimmt der Server-Notbetrieb (wenn an), sonst antwortet die API mit 503.
        {health === 'error' && ' Backend nicht erreichbar.'}
        {health && health !== 'error' && !health.push_configured && ' Web Push ist im Backend gerade nicht verfügbar.'}
      </p>

      {role !== 'leader' ? (
        <p className="hint">
          Dieser Tab spiegelt nur. Live wird im Tab mit dem Badge „rechnet“ gesteuert.
          {meta?.live ? ' Die Live-Sitzung läuft dort.' : ''}
        </p>
      ) : (
        <>
          {!b.token ? (
            <div className="frow">
              <input type="password" placeholder="Dispatch-Token" value={token} onChange={(e) => setToken(e.target.value)} data-testid="live-token" />
              <button className="btn" disabled={!token.trim()} onClick={() => b.setToken(token)}>
                Speichern
              </button>
            </div>
          ) : (
            <p className="small">
              Dispatch-Token ist in diesem Browser gespeichert{tokenHash && !unknownToken ? ` (Hash ${tokenHash.slice(0, 8)}…)` : ''}.{' '}
              {b.status !== 'on' && (
                <button className="btn small" onClick={() => b.setToken('')}>
                  entfernen
                </button>
              )}
            </p>
          )}
          {unknownToken && tokenHash && (
            <div className="secret" data-testid="live-token-hash">
              <code className="name">Diesen Hash registrieren</code>
              <input readOnly value={tokenHash} onFocus={(e) => e.target.select()} aria-label="SHA-256 des Tokens in diesem Tab" />
              <button className="btn small" onClick={() => void navigator.clipboard?.writeText(tokenHash)}>
                kopieren
              </button>
            </div>
          )}
          {/* also before the first start: a browser with an unregistered token should not need a failed start to see this (D-70) */}
          {(!b.token || unknownToken || b.status === 'off') && <PairWithCode />}
          <p className="muted small">
            Ohne Code: Token für diesen Browser erzeugen und seinen Hash registrieren lassen: <a href="#/admin/keys">#/admin/keys</a>.
          </p>

          <label className="toggle" title="Für einen zweiten Rechner: übernimmt die Live-Sitzung, wenn die aktive Konsole ausfällt (D-51)">
            <input type="checkbox" checked={b.standby} onChange={(e) => b.setStandby(e.target.checked)} data-testid="live-standby" /> Bereitschaft: automatisch
            übernehmen, wenn die aktive Konsole 45 s nichts meldet
          </label>
          <label className="toggle" title="D-102: spart nachts rund 2 400 Function-Aufrufe">
            <input type="checkbox" checked={b.nightRest} onChange={(e) => b.setNightRest(e.target.checked)} data-testid="live-night-rest" /> Nachtruhe 0:30–10:30:
            ohne offene Bestellungen pausiert die Konsole; Bestellungen der Nacht werden um 10:30 angelegt
          </label>
          {b.token && <ServerFallback />}
          {b.status === 'rest' && (
            <div className="row-btns">
              <button className="btn btn-primary" onClick={() => void b.wakeUp(true)} data-testid="live-wake">
                Jetzt starten
              </button>
              <button className="btn" onClick={() => void b.stop()}>
                Live beenden
              </button>
            </div>
          )}
          {b.status !== 'on' && b.status !== 'connecting' && b.status !== 'standby' && b.status !== 'rest' && (
            <div className="live-start">
              <label className="field">
                <span>Simulierte Bestellungen</span>
                <select value={demand} onChange={(e) => setDemand(Number(e.target.value))}>
                  <option value={1}>normal</option>
                  <option value={0.5}>halb so viele</option>
                  <option value={0}>keine (nur echte API)</option>
                </select>
              </label>
              <label className="toggle">
                <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} /> neu beginnen statt fortsetzen
              </label>
              <div className="row-btns">
                {b.status === 'conflict' ? (
                  <button className="btn btn-primary" disabled={!b.token} onClick={() => void b.start({ takeover: true, demandScale: demand, fresh, manual: true })}>
                    Übernehmen
                  </button>
                ) : (
                  <button className="btn btn-primary" disabled={!b.token} onClick={() => void b.start({ demandScale: demand, fresh, manual: true })} data-testid="live-start">
                    Live starten
                  </button>
                )}
              </div>
            </div>
          )}
          {b.status === 'on' && (
            <div className="row-btns">
              <button className="btn" onClick={() => void b.stop()} data-testid="live-stop">
                Live beenden
              </button>
            </div>
          )}
          {b.status === 'on' && <KeepAwake />}
          {b.status === 'on' && <PairAnother />}
          {b.status === 'on' && <OfflineAlarm />}
          {b.status === 'on' && <FunctionHealth />}
        </>
      )}

      {meta?.live && (
        <>
          <LiveTools />

          <h4>Fahrer-Handys</h4>
          <p className="small">
            <a href={driverUrl} target="_blank" rel="noreferrer">
              {driverUrl}
            </a>{' '}
            <Copy text={driverUrl} /> <QrToggle text={driverUrl} label="Fahrer-App: mit der Handy-Kamera scannen" />
          </p>
          <p className="muted small">
            Anmeldung mit PIN {DEMO_PINS}. Push braucht einen Tipp auf „Benachrichtigungen aktivieren“, auf dem iPhone erst „Zum Home-Bildschirm“.
            Tracking-Links für Kunden stehen in der Bestellung.
          </p>
          {b.status === 'on' && (
            <dl className="kv small">
              <dt>API-Aufrufe und Fahreraktionen</dt>
              <dd>{b.stats.calls}</dd>
              <dt>Syncs zur Datenbank</dt>
              <dd>
                {b.stats.pushes}
                {b.stats.pushErrors ? ` · ${b.stats.pushErrors} Fehler` : ''}
              </dd>
              <dt>Function-Aufrufe dieser Konsole</dt>
              <dd data-testid="live-budget">{budgetText(b.callsPerHour)}</dd>
              <dt>Webhook-Zustellungen</dt>
              <dd>{b.stats.webhooks}</dd>
              <dt>Push-Abos · gesendet</dt>
              <dd>
                {b.stats.subscriptions} · {b.stats.notifications}
              </dd>
            </dl>
          )}

          <h4>API-Keys dieser Live-Sitzung</h4>
          {Object.keys(keys).length === 0 ? (
            <p className="muted small">Die Keys liegen nur im Browser, der die Sitzung gestartet hat. „Neu beginnen“ erzeugt neue.</p>
          ) : (
            <table className="keys small" data-testid="live-keys">
              <tbody>
                {RESTAURANTS.map((r) => {
                  const k = keys[`rst_${r.slug}`];
                  return k ? (
                    <tr key={r.slug}>
                      <td>{r.name}</td>
                      <td>
                        <code>{k.slice(0, 14)}…</code>
                      </td>
                      <td>
                        <Copy text={k} />
                      </td>
                    </tr>
                  ) : null;
                })}
              </tbody>
            </table>
          )}
          {example && (
            <>
              <p className="muted small">
                Basis-URL <code>{FUNCTION_URL}</code> · Demo-Keys gelten hier nicht · <a href="#/pos">Mock-Kasse</a> sendet wahlweise über die Live-API.
              </p>
              <pre className="code small">{example}</pre>
              <Copy text={example} label="curl kopieren" />
            </>
          )}

          <FixedKeys />
          <DayReports />
          <ShiftPlan />
          <CashPanel />

          <h4>Empfangene Webhooks</h4>
          <p className="muted small">Standard-Ziel jedes Restaurants ist der eingebaute Empfänger der Function; er prüft X-Liefo-Signature.</p>
          <ul className="inbox small" data-testid="live-inbox">
            {b.inbox.length === 0 && <li className="muted">noch keine</li>}
            {b.inbox.map((e, i) => (
              <li key={`${e.deliveryId}-${i}`}>
                <span className="t">{e.receivedAt ? new Date(e.receivedAt).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }) : ''}</span> <code>{e.event}</code>{' '}
                {e.restaurantId.replace(/^rst_/, '')} <span className={`pill ${e.signatureValid ? '' : 'warn'}`}>{e.signatureValid ? 'Signatur ok' : 'Signatur falsch'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const dmy = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const whenBerlin = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);

/** The checklist's items (D-141): what is done, and the next step for what is not. */
export function setupItems(s: SetupState, drivers: string[], today: string): { key: string; label: string; ok: boolean; text: string }[] {
  const reach = drivers.filter((id) => (s.driver_devices[id] ?? 0) > 0).length;
  const reportAge = s.last_report ? Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${s.last_report}T12:00:00Z`)) / 86_400_000) : null;
  return [
    { key: 'db', label: 'Datenbank aktuell', ok: s.missing.length === 0, text: s.missing.length ? `Es fehlen ${s.missing.join(', ')}: ${s.migration} im SQL-Editor ausführen.` : 'alle Tabellen da' },
    { key: 'push', label: 'Web Push eingerichtet', ok: s.push_configured, text: s.push_configured ? 'Schlüssel hinterlegt' : 'VAPID-Schlüssel fehlen als Supabase-Secrets (README, Live-Modus).' },
    {
      key: 'alarm',
      label: 'Alarm-Handy gekoppelt',
      // a phone turned away by the push service (D-317) has to be coupled again
      ok: s.alarm_phones > 0 && !s.alarm_gone?.length,
      text: s.alarm_gone?.length
        ? `${s.alarm_gone.map((g) => `„${g.label}“`).join(', ')} bekommt keine Alarme mehr (vom Push-Dienst abgelehnt, ${new Date(s.alarm_gone[0]!.at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}): in „Offline-Alarm aufs Handy“ neu koppeln, gleicher Name.${s.alarm_phones ? ` Noch ${s.alarm_phones} ${s.alarm_phones === 1 ? 'Handy' : 'Handys'} aktiv.` : ''}`
        : s.alarm_phones
          ? `${s.alarm_phones} ${s.alarm_phones === 1 ? 'Handy' : 'Handys'}`
          : '„Offline-Alarm aufs Handy“ öffnen, QR-Code mit dem Handy scannen, dann „Test-Alarm senden“.',
    },
    {
      key: 'drivers',
      label: 'Fahrer bekommen Push',
      ok: reach > 0,
      text: reach ? `${reach} von ${drivers.length} Fahrern` : 'Fahrer tippen in der Fahrer-App „Benachrichtigungen aktivieren“; prüfen im Schichtplan unter „Push an Fahrer“.',
    },
    {
      key: 'keys',
      label: 'Feste Keys für Kasse oder Tablet',
      ok: s.integration_keys > 0,
      text: s.integration_keys ? `${s.integration_keys} ${s.integration_keys === 1 ? 'Restaurant' : 'Restaurants'}` : '„Feste Keys für echte Kassen“ → „Erzeugen“, das Tablet per QR-Code anmelden.',
    },
    {
      key: 'selftest',
      label: 'Selbsttest',
      ok: !!s.selftest?.ok,
      text: !s.selftest ? 'Noch keiner; läuft täglich um 10:55, solange Live an ist.' : s.selftest.ok ? `zuletzt ${whenBerlin(s.selftest.at)} beantwortet` : `zuletzt ${whenBerlin(s.selftest.at)} ohne gültige Antwort`,
    },
    {
      key: 'report',
      label: 'Tagesbericht',
      ok: reportAge !== null && reportAge <= 2,
      text: !s.last_report ? 'Noch keiner; entsteht beim ersten Tageswechsel nach 4 Uhr.' : reportAge !== null && reportAge <= 2 ? `zuletzt ${dmy(s.last_report)}` : `zuletzt ${dmy(s.last_report)}; der nächste entsteht beim ersten Lauf nach 4 Uhr (Browser oder Server).`,
    },
  ];
}

/**
 * Checklist for live operation (D-141), with the banner for a missing migration (D-136): asked once per live
 * start, so a feature that needs a table, a phone or a key does not fail without a word.
 */
function SetupChecklist() {
  const b = useBridge();
  const drivers = useMirror((m) => m.store.all('drivers').map((d) => d.id), []);
  const [state, setState] = useState<SetupState | null>(null);
  // what "Jetzt aufräumen" removed (D-487)
  const [cleaned, setCleaned] = useState('');
  const [formerMsg, setFormerMsg] = useState('');
  // the password for backup files (D-404), also for „Sicherung herunterladen“ (D-423)
  const [pw, setPw] = useState('');
  const [hidden, setHidden] = useState(loadTodoHidden);
  const [repeatMsg, setRepeatMsg] = useState('');
  useEffect(() => {
    let off = false;
    void b.setup().then((r) => {
      if (!off && !('error' in r) && Array.isArray(r.missing)) setState(r);
    });
    return () => {
      off = true;
    };
  }, [b]);
  if (!state) return null;
  const items = setupItems(state, drivers, berlinDay(Date.now()));
  const done = items.filter((i) => i.ok).length;
  const today = berlinDay(Date.now());
  // hidden until tomorrow on this computer (D-446)
  const todo = todoItems(state, today).filter((x) => hidden[x.key] !== today);
  const hide = (key: string) => {
    const h = { ...Object.fromEntries(Object.entries(hidden).filter(([, d]) => d === today)), [key]: today };
    setHidden(h);
    saveTodoHidden(h);
  };
  const resend = (x: { id: number; text: string }) =>
    void b.notice(x.text, 'all', true, null).then((r) => {
      if ('error' in r) setRepeatMsg(r.error);
      else {
        setRepeatMsg(`Erneut gesendet an ${r.drivers ?? 0} Fahrer, sie bestätigen in der App.`);
        setState({ ...state, notice_repeat: (state.notice_repeat ?? []).filter((y) => y.text !== x.text) });
      }
    });
  return (
    <>
      {todo.length > 0 && (
        // what needs doing today, each with the way there (D-417)
        <div className="todo-bar small" data-testid="todo-today">
          <b>Heute zu tun:</b>{' '}
          {todo.map((x) => (
            <span key={x.key} className="todo-item">
              <button className="btn small" onClick={x.go} data-testid={`todo-${x.key}`}>
                {x.text}
              </button>
              <button className="btn small todo-hide" title="Bis morgen ausblenden" aria-label={`${x.text}: bis morgen ausblenden`} onClick={() => hide(x.key)} data-testid={`todo-hide-${x.key}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {state.missing.length > 0 && (
        <div className="hint-box warn" role="alert" data-testid="schema-banner">
          <b>Datenbank-Update fehlt.</b> Es fehlen die Tabellen {state.missing.join(', ')}. Schichtplan, Kasse, Verdienstgrenzen, regelmäßige Wünsche und Abwesenheiten gehen erst danach. Einmal im SQL-Editor
          von Supabase ausführen: <code>{state.migration}</code> <Copy text={state.migration} label="Pfad kopieren" />
        </div>
      )}
      <details className="setup" data-testid="setup">
        <summary>{done === items.length ? 'Einrichtung komplett ✓' : `Einrichtung: ${done} von ${items.length} erledigt`}</summary>
        <ul className="setup-list">
          {items.map((i) => (
            <li key={i.key} className={i.ok ? 'ok' : 'todo'} data-testid={`setup-${i.key}`}>
              <span aria-hidden="true">{i.ok ? '✓' : '✕'}</span> <b>{i.label}</b>: {i.text}
            </li>
          ))}
        </ul>
        {state.off && state.off.length > 0 && (
          // what the open migration switches on (D-299), with the refusals since the function started
          <div className="small" data-testid="setup-off">
            <b>Bis zum Datenbank-Update aus ({state.off.length}):</b>
            <ul>
              {state.off.map((f) => (
                <li key={f.col}>
                  {f.d} {f.what}
                  {state.misses?.[f.col] ? <span className="muted"> · {state.misses[f.col]}× abgelehnt seit Start der Function</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        {state.former && state.former.length > 0 && (
          // drivers without a shift for half a year (D-349): delete what Liefo keeps about them
          <details className="small" data-testid="setup-former">
            <summary>Ehemalige Fahrer ({state.former.length}): seit über einem halben Jahr keine Schicht</summary>
            {state.former.map((f) => (
              <div key={f.driver_id} data-testid="setup-former-row">
                <b>{f.first_name}</b> <span className="muted">letzte Schicht {f.last_day.split('-').reverse().join('.')}</span>
                {f.delete_on && (
                  <span className="warn" data-testid="setup-former-delete-on">
                    {' '}
                    · wird am {f.delete_on.split('-').reverse().join('.')} gelöscht
                  </span>
                )}
                <DriverGdpr driverId={f.driver_id} name={f.first_name} onMessage={setFormerMsg} />
              </div>
            ))}
            {formerMsg && <p>{formerMsg}</p>}
          </details>
        )}
        <p className="small">
          {/* Liefo's own tables as a file (D-351) */}
          <button
            className="btn small"
            disabled={pw.length > 0 && pw.length < MIN_PASSWORD}
            onClick={() =>
              void b.backup().then(async (r) => {
                if ('error' in r) return setFormerMsg(String(r.error));
                // with the password of „Sicherungen“ encrypted here (D-423)
                const out = pw ? await encryptBackup(JSON.stringify(r), pw) : r;
                const url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `liefo-sicherung-${berlinDay(Date.now())}${pw ? '.verschluesselt' : ''}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setFormerMsg(
                  `Sicherung heruntergeladen${pw ? ', verschlüsselt' : ''}: Schichtplan, Einstellungen, Stundenzettel, Bargeld, Rückmeldungen und die Tagesberichte von 62 Tagen.`,
                );
              })
            }
            data-testid="setup-backup"
          >
            Sicherung herunterladen
          </button>{' '}
          <span className="muted">Liefos eigene Tabellen als JSON, ohne Schlüssel und Push-Abos{pw ? '; mit dem Passwort unter „Sicherungen“ verschlüsselt' : ''}.</span>
        </p>
        <BackupBox state={state} onState={setState} pw={pw} setPw={setPw} />
        {state.retention && state.retention.length > 0 && (
          // how long what is kept (D-426)
          <details className="small" data-testid="setup-retention">
            <summary>Löschfristen</summary>
            <table className="mini">
              <tbody>
                {state.retention.map((x) => (
                  <tr key={x.what}>
                    <td>{x.what}</td>
                    <td>{x.keep}</td>
                    {/* how many now and the oldest, where Liefo can count them (D-447) */}
                    <td className={x.stale ? 'warn' : 'muted'} data-testid={x.stale ? 'retention-stale' : undefined}>
                      {x.count == null ? '' : x.count === 0 ? 'leer' : `${x.count}, ältester ${x.oldest ? `${dmy(x.oldest)}${x.oldest.slice(0, 4)}` : '–'}`}
                      {/* older than kept (D-472): the cleanup hangs */}
                      {x.stale ? ' – älter als die Frist, Aufräumen prüfen' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small">
              <label>
                <input
                  type="checkbox"
                  checked={!!state.retention_auto}
                  onChange={(e) =>
                    void b.retentionAuto(e.target.checked).then((r) => {
                      if ('error' in r) setCleaned(r.error);
                      else setState({ ...state, retention_auto: r.retention_auto });
                    })
                  }
                  data-testid="retention-auto"
                />{' '}
                Jeden Montag um 18 Uhr nach diesen Fristen aufräumen
              </label>
            </p>
            {state.retention.some((x) => x.stale) && (
              // the lists cut to their time now (D-487)
              <p className="row-btns">
                <button
                  className="btn small"
                  onClick={() =>
                    void b.retentionClean().then((r) => {
                      if ('error' in r) return setCleaned(r.error);
                      setState({ ...state, retention: r.retention });
                      const parts = Object.entries(r.removed).map(([what, n]) => `${what} ${n}`);
                      setCleaned(parts.length ? `Aufgeräumt: ${parts.join(', ')}.` : 'Nichts zu löschen.');
                    })
                  }
                  data-testid="retention-clean"
                >
                  Jetzt aufräumen
                </button>
              </p>
            )}
            {cleaned && (
              <p className="muted" data-testid="retention-cleaned">
                {cleaned}
              </p>
            )}
          </details>
        )}
        {state.month_open && (
          // the month before not closed by the 5th (D-405)
          <p className="small warn" data-testid="setup-month-open">
            {state.month_open.slice(5, 7)}/{state.month_open.slice(0, 4)} ist noch nicht abgeschlossen: nach dem Lohnexport unter „Tagesberichte“ „Monat abschließen“.
          </p>
        )}
        {state.notice_confirm && (
          // the last important notice (D-415)
          <p className={`small ${state.notice_confirm.missing.length ? 'warn' : 'muted'}`} data-testid="setup-notice-confirm">
            Wichtige Nachricht „{state.notice_confirm.text}“: {state.notice_confirm.confirmed} von {state.notice_confirm.total} bestätigt
            {state.notice_confirm.missing.length ? `, fehlt: ${state.notice_confirm.missing.join(', ')}` : ''}.
          </p>
        )}
        {state.notice_repeat && state.notice_repeat.length > 0 && (
          // instructions a year old (D-438): § 12 ArbSchG wants them at least once a year
          <div className="small warn" data-testid="setup-notice-repeat">
            Unterweisung wiederholen (mindestens jährlich, § 12 ArbSchG):
            <ul>
              {state.notice_repeat.map((x) => (
                <li key={x.id}>
                  „{x.text.length > 80 ? `${x.text.slice(0, 79)}…` : x.text}“ vom {new Date(x.at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' })}{' '}
                  <button className="btn small" onClick={() => resend(x)} data-testid={`setup-notice-repeat-${x.id}`}>
                    Erneut senden (wichtig, an alle)
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {repeatMsg && <p className="small">{repeatMsg}</p>}
        {state.due_open && state.due_open.length > 0 && (
          // answers awaited by a time (D-415)
          <p className="small" data-testid="setup-due-open">
            Antwort erwartet:{' '}
            {state.due_open
              .map((x) => `${x.name} bis ${new Date(x.due_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}${x.late ? ' (überfällig)' : ''}`)
              .join(', ')}
          </p>
        )}
        {state.push_gone ? (
          <p className="small warn" data-testid="setup-push-gone">
            {state.push_gone} {state.push_gone === 1 ? 'Fahrer-Handy bekommt' : 'Fahrer-Handys bekommen'} keine Pushes mehr (vom Push-Dienst abgelehnt); die Fahrer-App bittet um Neu-Aktivieren.
          </p>
        ) : null}
      </details>
    </>
  );
}

/** Tables a backup can put back (D-366), as the function knows them; the others have running numbers. */
const RESTORE_TABLES: [string, string][] = [
  ['shift_wishes', 'Wünsche und Schichten'],
  ['plan_settings', 'Schichtplan-Einstellungen'],
  ['plan_template', 'Standardwoche'],
  ['wish_patterns', 'feste Wünsche'],
  ['driver_prefs', 'Fahrer-Einstellungen'],
  ['driver_lang', 'Sprache'],
  ['driver_absences', 'Abwesenheiten'],
  ['driver_free', 'freie Tage'],
  ['driver_limits', 'Verdienstgrenzen'],
  ['timesheet_acks', 'Stundenzettel bestätigt'],
  ['shift_feedback', 'Rückmeldungen'],
  ['shift_checkins', '„Bin dabei“'],
  ['fn_calls', 'Function-Aufrufe'],
];

/**
 * The weekly backup into the private bucket (D-358) and putting a table back from it or from a downloaded file
 * (D-366): first what it would write, then with the table's name typed in. Former drivers deleted by themselves (D-367).
 */
function BackupBox({ state, onState, pw, setPw }: { state: SetupState; onState: (s: SetupState) => void; pw: string; setPw: (v: string) => void }) {
  const b = useBridge();
  const [list, setList] = useState<{ name: string; at: number; size: number }[] | null>(null);
  const [msg, setMsg] = useState('');
  const [source, setSource] = useState<string>('');
  const [file, setFile] = useState<Record<string, Record<string, unknown>[]> | null>(null);
  const [table, setTable] = useState('shift_wishes');
  const [view, setView] = useState<RestoreView | null>(null);
  const [confirm, setConfirm] = useState('');
  // only one driver's rows (D-389)
  const [onlyDriver, setOnlyDriver] = useState('');
  // the way back of the last restore (D-397), the read test (D-398), a password for files (D-404)
  const [undo, setUndo] = useState<string | null>(null);
  const [check, setCheck] = useState<BackupCheck | null>(state.backup_check ?? null);
  // the year-end backups (D-554)
  const [years, setYears] = useState<{ name: string; at: number; size: number }[] | null>(null);
  // read back after it was made (D-573)
  const [yearCheck, setYearCheck] = useState<YearBackupCheck | null>(null);
  const load = () =>
    void b.backups().then((r) => {
      if ('error' in r) setMsg(r.error);
      else {
        setList(r.backups);
        setYears(r.year_backups ?? []);
        setYearCheck(r.year_backup_check ?? null);
        setUndo(r.undo?.name ?? null);
        if (r.backup_check !== undefined) setCheck(r.backup_check);
        if (!source && r.backups[0]) setSource(r.backups[0].name);
      }
    });
  const save = async (data: unknown, name: string) => {
    // with a password the file is encrypted here, in the browser (D-404)
    const out = pw ? await encryptBackup(JSON.stringify(data), pw) : data;
    const url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = pw ? name.replace(/\.json$/, '.verschluesselt.json') : name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const dt = (ms: number) => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  const from = (): { backup: string } | { rows: Record<string, unknown>[] } | null => (source === 'file' ? (file ? { rows: file[table] ?? [] } : null) : source ? { backup: source } : null);
  // only the ticked fields of the changed rows (D-452)
  const [fields, setFields] = useState<string[]>([]);
  const preview = (only?: string[]) => {
    const f = from();
    if (!f) return setMsg('Erst eine Sicherung wählen.');
    setView(null);
    setDiffShown(5);
    void b.restore(table, f, undefined, onlyDriver || null, only?.length ? only : null).then((r) => ('error' in r ? setMsg(r.error) : (setView(r), setMsg(''))));
  };
  // a table that lost rows, from the backup before (D-442)
  const fromPrev = (t: string, prev: string) => {
    setSource(prev);
    setTable(t);
    setOnlyDriver('');
    setFields([]);
    setView(null);
    setDiffShown(5);
    void b.restore(t, { backup: prev }).then((r) => ('error' in r ? setMsg(r.error) : (setView(r), setMsg(''))));
  };
  const diffFields = [...new Set((view?.diff ?? []).flatMap((d) => d.fields.map((f) => f.name)))];
  const [diffShown, setDiffShown] = useState(5);
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString('de-DE')} KB`;
  const drivers = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as const), []);
  return (
    <details className="small" data-testid="setup-backups" onToggle={(e) => (e.currentTarget.open && !list ? load() : undefined)}>
      <summary>
        Sicherungen{state.backup_at ? `: zuletzt ${new Date(state.backup_at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}` : ''}
        {state.backup_auto === false ? ' (wöchentlich aus)' : ''}
      </summary>
      <p className="row-btns">
        <label className="toggle">
          <input
            type="checkbox"
            checked={state.backup_auto !== false}
            onChange={(e) => void b.backupAuto(e.target.checked).then((r) => ('error' in r ? setMsg(r.error) : onState({ ...state, backup_auto: r.backup_auto })))}
            data-testid="backup-auto"
          />{' '}
          Jede Woche in einen privaten Speicher bei Supabase sichern (die letzten 4 bleiben)
        </label>{' '}
        <button
          className="btn small"
          onClick={() =>
            void b.backupNow().then((r) => {
              if ('error' in r && !('backups' in r)) return setMsg(r.error);
              setList(r.backups);
              setMsg('name' in r && r.name ? `Gesichert: ${r.name}` : `Nicht gesichert: ${r.error ?? 'unbekannt'}`);
            })
          }
          data-testid="backup-now"
        >
          Jetzt sichern
        </button>
      </p>
      {state.backup_error && (
        // a failed backup (D-377)
        <p className="warn" data-testid="backup-error">
          Letzte Sicherung gescheitert ({new Date(state.backup_error.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}): {state.backup_error.message}
        </p>
      )}
      {list && (
        // each one to download (D-378)
        <p className="muted" data-testid="backup-list">
          {list.length
            ? list.map((x) => (
                <span key={x.name}>
                  {x.name} ({kb(x.size)}){' '}
                  <button
                    className="link-btn"
                    disabled={pw.length > 0 && pw.length < MIN_PASSWORD}
                    onClick={() =>
                      void b.backupGet(x.name).then((r) => {
                        if ('error' in r && typeof r.error === 'string') return setMsg(r.error);
                        void save(r, x.name).then(() => setMsg(pw ? `${x.name} verschlüsselt heruntergeladen; ohne das Passwort ist die Datei nicht lesbar.` : ''));
                      })
                    }
                    data-testid="backup-download"
                  >
                    herunterladen
                  </button>{' '}
                  ·{' '}
                </span>
              ))
            : 'Noch keine Sicherung im Speicher.'}
        </p>
      )}
      {years && (
        // kept apart from the weekly ones, not cut by the cleanup (D-554)
        <p className="muted" data-testid="backup-years">
          Jahressicherungen (am 31.12. ab 18 Uhr, die letzten 10 bleiben):{' '}
          {yearCheck && (
            <span className={yearCheck.ok ? undefined : 'err'} data-testid="backup-year-check">
              {yearCheck.ok ? `zuletzt gelesen ${yearCheck.name}: ${yearCheck.tables} Tabellen, ${yearCheck.rows} Zeilen ✓` : `${yearCheck.name} nicht lesbar: ${yearCheck.error}`}.{' '}
            </span>
          )}
          {years.length
            ? years.map((x) => (
                <span key={x.name}>
                  {x.name} ({kb(x.size)}){' '}
                  <button
                    className="link-btn"
                    onClick={() =>
                      void b.backupGet(x.name).then((r) => {
                        if ('error' in r && typeof r.error === 'string') return setMsg(r.error);
                        void save(r, x.name);
                      })
                    }
                    data-testid="backup-year-download"
                  >
                    herunterladen
                  </button>{' '}
                  ·{' '}
                </span>
              ))
            : 'noch keine. '}
          <button
            className="btn small"
            onClick={() =>
              void b.backupYear().then((r) => {
                if ('error' in r) return setMsg(r.error);
                setYears(r.year_backups);
                if (r.check) setYearCheck(r.check);
                setMsg(r.name ? `Jahressicherung: ${r.name}${r.check ? (r.check.ok ? ', gelesen und vollständig' : `, nicht lesbar: ${r.check.error}`) : ''}` : '');
              })
            }
            data-testid="backup-year-now"
          >
            Jahressicherung jetzt
          </button>
        </p>
      )}
      {check && (
        // the newest backup read once a week (D-398)
        <p className={check.ok ? 'muted' : 'warn'} data-testid="backup-check">
          {check.ok
            ? `Lesetest ${dt(check.at)}: ${check.name} lesbar, ${check.tables} Tabellen, ${check.rows.toLocaleString('de-DE')} Zeilen.`
            : `Lesetest ${dt(check.at)}: ${check.name} nicht lesbar (${check.error ?? 'unbekannt'}). „Jetzt sichern“ und die Datei herunterladen.`}
          {check.drops?.length ? (
            // rows gone since the backup before (D-416)
            <span className="warn" data-testid="backup-drops">
              {' '}
              Weniger Zeilen als in der Sicherung davor: {check.drops.map((d) => `${d.table} ${d.before} → ${d.now}`).join(', ')}. Prüfen und bei Bedarf aus der älteren Sicherung zurückholen.
              {check.prev &&
                check.drops
                  .filter((d) => RESTORE_TABLES.some(([k]) => k === d.table))
                  .map((d) => (
                    <button key={d.table} className="btn small" onClick={() => fromPrev(d.table, check.prev!)} data-testid={`backup-drop-restore-${d.table}`}>
                      {d.table} aus {check.prev!.replace(/^liefo-/, '').replace(/\.json$/, '')} ansehen
                    </button>
                  ))}
            </span>
          ) : null}
        </p>
      )}
      {state.row_check?.drops?.length ? (
        // the core tables counted once a day (D-453)
        <p className="warn" data-testid="row-check-drops">
          Seit gestern weniger Zeilen: {state.row_check.drops.map((d) => `${d.table} ${d.before} → ${d.now}`).join(', ')}. Mit der letzten Sicherung vergleichen und bei Bedarf zurückholen.
        </p>
      ) : null}
      {state.row_check?.history && state.row_check.history.length > 1 && (
        // the counts of the last 7 days (D-467)
        <details data-testid="row-check-history">
          <summary>Zeilen der letzten {state.row_check.history.length} Tage</summary>
          <div className="table-scroll">
            <table className="mini">
              <thead>
                <tr>
                  <th>Tabelle</th>
                  {state.row_check.history.map((h) => (
                    <th key={h.day}>{dmy(h.day)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...new Set(state.row_check.history.flatMap((h) => Object.keys(h.counts)))].map((t) => (
                  <tr key={t}>
                    <td>{t}</td>
                    {state.row_check!.history!.map((h) => (
                      <td key={h.day} className="num">
                        {h.counts[t] ?? '–'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <p className="row-btns">
        {/* downloads and files with a password (D-404) */}
        <input
          type="password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          placeholder="Passwort für Dateien (optional)"
          autoComplete="new-password"
          aria-label="Passwort für Sicherungsdateien"
          style={{ width: '14rem' }}
          data-testid="backup-password"
        />{' '}
        <span className="muted">{pw && pw.length < MIN_PASSWORD ? `mindestens ${MIN_PASSWORD} Zeichen` : 'Mit Passwort wird die Datei im Browser verschlüsselt; es wird nirgends gespeichert.'}</span>
      </p>
      <p className="row-btns">
        Zurückholen aus{' '}
        <select value={source} onChange={(e) => (setSource(e.target.value), setView(null))} aria-label="Sicherung" data-testid="restore-source">
          <option value="">Sicherung …</option>
          {(list ?? []).map((x) => (
            <option key={x.name} value={x.name}>
              {x.name}
            </option>
          ))}
          <option value="file">Datei vom Rechner …</option>
        </select>{' '}
        {source === 'file' && (
          <input
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              void f.text().then(async (t) => {
                try {
                  let raw = JSON.parse(t) as unknown;
                  // an encrypted one needs the password (D-404)
                  if (isEncrypted(raw)) {
                    if (!pw) return setMsg('Verschlüsselte Sicherung: erst das Passwort eingeben, dann die Datei wählen.');
                    raw = JSON.parse(await decryptBackup(raw, pw));
                  }
                  const x = raw as { tables?: Record<string, Record<string, unknown>[]> };
                  if (!x.tables) throw new Error('keine Sicherung');
                  setFile(x.tables);
                  setMsg('');
                } catch (err) {
                  setMsg(err instanceof Error && /Passwort/.test(err.message) ? err.message : 'Das ist keine Liefo-Sicherung.');
                }
              });
            }}
            data-testid="restore-file"
          />
        )}{' '}
        Tabelle{' '}
        <select value={table} onChange={(e) => (setTable(e.target.value), setView(null))} aria-label="Tabelle" data-testid="restore-table">
          {RESTORE_TABLES.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>{' '}
        {RESTORE_DRIVER_TABLES.has(table) && (
          <>
            {' '}
            nur Fahrer{' '}
            <select value={onlyDriver} onChange={(e) => (setOnlyDriver(e.target.value), setView(null))} aria-label="Nur ein Fahrer" data-testid="restore-driver">
              <option value="">alle</option>
              {drivers.map(([id, n]) => (
                <option key={id} value={id}>
                  {n}
                </option>
              ))}
            </select>
          </>
        )}{' '}
        <button className="btn small" onClick={() => (setFields([]), preview())} data-testid="restore-preview">
          Vorschau
        </button>
      </p>
      {view && (
        <div data-testid="restore-view">
          <p>
            {view.rows_backup} Zeilen in der Sicherung, {view.rows_now} jetzt: {view.fresh} würden neu angelegt, {view.changed} überschrieben, {view.same} sind gleich. Gelöscht wird nichts.
            {view.sample.length ? <span className="muted"> Zum Beispiel: {view.sample.join(', ')}</span> : null}
          </p>
          {view.diff && view.diff.length > 0 && (
            // what changes, field by field (D-427)
            <table className="mini" data-testid="restore-diff">
              <thead>
                <tr>
                  <th>Zeile</th>
                  <th>Feld</th>
                  <th>jetzt</th>
                  <th>aus der Sicherung</th>
                </tr>
              </thead>
              <tbody>
                {view.diff.slice(0, diffShown).flatMap((d) =>
                  d.fields.map((f, i) => (
                    <tr key={`${d.key}-${f.name}`}>
                      <td>{i === 0 ? d.key : ''}</td>
                      <td>{f.name}</td>
                      <td>{f.now}</td>
                      <td>{f.backup}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          )}
          {view.diff && view.diff.length > diffShown && (
            // 5 more at a time, up to 30 (D-466)
            <button className="btn small" onClick={() => setDiffShown(diffShown + 5)} data-testid="restore-diff-more">
              Weitere {Math.min(5, view.diff.length - diffShown)} Zeilen ({view.diff.length - diffShown} übrig{view.changed > view.diff.length ? `, von ${view.changed} geänderten` : ''})
            </button>
          )}
          {diffFields.length > 1 && view.written === undefined && (
            // only some fields (D-452): the rest of each row stays as it is, new rows stay out
            <p className="row-btns" data-testid="restore-fields">
              Nur diese Felder:{' '}
              {diffFields.map((f) => (
                <label key={f} className="toggle">
                  <input type="checkbox" checked={fields.includes(f)} onChange={(e) => setFields(e.target.checked ? [...fields, f] : fields.filter((x) => x !== f))} data-testid={`restore-field-${f}`} /> {f}
                </label>
              ))}{' '}
              <button className="btn small" disabled={!fields.length} onClick={() => preview(fields)} data-testid="restore-fields-preview">
                Vorschau nur damit
              </button>
            </p>
          )}
          {view.fields?.length ? <p className="muted">Nur die Felder {view.fields.join(', ')}; neue Zeilen werden nicht angelegt.</p> : null}
          {view.written !== undefined ? (
            <p className="ok">{view.written} Zeilen zurückgeholt.</p>
          ) : view.fresh + view.changed > 0 ? (
            <p className="row-btns">
              Zur Bestätigung „{view.table}“ eingeben:{' '}
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Tabelle bestätigen" data-testid="restore-confirm" />{' '}
              <button
                className="btn small danger"
                disabled={confirm !== view.table}
                onClick={() => {
                  const f = from();
                  if (f) void b.restore(table, f, confirm, onlyDriver || null, view.fields ?? null).then((r) => ('error' in r ? setMsg(r.error) : (setView(r), setConfirm(''), setUndo(r.undo ?? null))));
                }}
                data-testid="restore-go"
              >
                Zurückholen
              </button>
            </p>
          ) : null}
        </div>
      )}
      {undo && (
        // the last restore taken back (D-397), 7 days
        <p className="row-btns" data-testid="restore-undo-row">
          Letztes Zurückholen ({undo.replace(/^undo-/, '').replace(/\.json$/, '')}):{' '}
          <button
            className="btn small"
            onClick={() =>
              void b.restoreUndo(undo).then((r) => {
                if ('error' in r) return setMsg(r.error);
                setUndo(null);
                setView(null);
                setMsg(`Rückgängig gemacht: ${r.restored} Zeilen wie vorher, ${r.removed} neu angelegte entfernt.`);
              })
            }
            data-testid="restore-undo"
          >
            Zurückholen rückgängig
          </button>
        </p>
      )}
      <p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={!!state.former_auto}
            onChange={(e) => void b.formerAuto(e.target.checked).then((r) => ('error' in r ? setMsg(r.error) : onState({ ...state, former_auto: r.former_auto })))}
            data-testid="former-auto"
          />{' '}
          Ehemalige 12 Monate nach der letzten Schicht automatisch löschen; die Alarm-Handys hören es 14 Tage vorher. Lohn- und Kassendaten bleiben.
        </label>
      </p>
      <p className="row-btns">
        {/* the settings of this browser to another computer (D-372) */}
        Einstellungen dieser Konsole:{' '}
        <button
          className="btn small"
          onClick={() => {
            const f = exportSettings(localStorage);
            const url = URL.createObjectURL(new Blob([JSON.stringify(f, null, 1)], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = `liefo-einstellungen-${berlinDay(Date.now())}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setMsg(`Exportiert: ${Object.keys(f.values).map((k) => SETTINGS_NAMES[k as keyof typeof SETTINGS_NAMES]).join(', ') || 'noch nichts eingestellt'}.`);
          }}
          data-testid="settings-export"
        >
          Exportieren
        </button>{' '}
        <label className="btn small">
          Importieren
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              void f.text().then((t) => {
                const r = importSettings(localStorage, t);
                setMsg('error' in r ? `Nicht übernommen: ${r.error}.` : `Übernommen: ${r.taken.map((k) => SETTINGS_NAMES[k]).join(', ')}. Seite neu laden, damit alles greift.`);
              });
            }}
            data-testid="settings-import"
          />
        </label>
        <span className="muted"> Lohn-CSV mit Lohnarten und DATEV-Nummern, Vorlagen, Nachtruhe.</span>
      </p>
      {state.privacy_log && state.privacy_log.length > 0 && (
        // information, deleting, restoring with the time (D-390)
        <details data-testid="privacy-log">
          <summary>Datenschutz-Protokoll ({state.privacy_log.length})</summary>
          <button
            className="btn small"
            onClick={() =>
              // all entries as CSV for the accountability (D-403)
              void b.privacyLog().then((r) => {
                if ('error' in r) return setMsg(r.error);
                const name = (id?: string) => (id ? (drivers.find(([x]) => x === id)?.[1] ?? id) : '');
                const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
                const csv = `\uFEFF${['Zeit;Art;Fahrer;Detail', ...r.privacy_log.map((e) => [new Date(e.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }), q(PRIVACY_WHAT[e.what] ?? e.what), q(name(e.driver_id)), q(e.detail ?? '')].join(';'))].join('\r\n')}\r\n`;
                const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `liefo-datenschutz-protokoll-${berlinDay(Date.now())}.csv`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              })
            }
            data-testid="privacy-csv"
          >
            Als CSV
          </button>
          <ul>
            {state.privacy_log.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                {new Date(e.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })} {PRIVACY_WHAT[e.what]}
                {e.driver_id ? ` · ${drivers.find(([id]) => id === e.driver_id)?.[1] ?? e.driver_id}` : ''}
                {e.detail ? ` · ${e.detail}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {msg && <p data-testid="backup-msg">{msg}</p>}
    </details>
  );
}

/** What needs doing today (D-417), from the checklist state; each with the way to it. */
function todoItems(state: SetupState, today: string): { key: string; text: string; go: () => void }[] {
  const go = (sel: string, open: string[] = []) => () => {
    for (const o of open) {
      const d = document.querySelector<HTMLDetailsElement>(o);
      if (d) d.open = true;
    }
    setTimeout(() => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), 50);
  };
  const card = (name: string) => () => {
    window.dispatchEvent(new CustomEvent('liefo-find-driver', { detail: { name } }));
    setTimeout(() => document.querySelector('[data-testid="month-hours"]')?.scrollIntoView({ block: 'center' }), 400);
  };
  const out: { key: string; text: string; go: () => void }[] = [];
  for (const x of state.eau_late ?? []) out.push({ key: `eau-${x.driver_id}`, text: `eAU fehlt: ${x.name}`, go: card(x.name) });
  for (const x of (state.due_open ?? []).filter((d) => d.late)) out.push({ key: `due-${x.driver_id}`, text: `Antwort überfällig: ${x.name}`, go: card(x.name) });
  if (state.notice_confirm?.missing.length) out.push({ key: 'notice', text: `Wichtige Nachricht: ${state.notice_confirm.missing.length} nicht bestätigt`, go: go('[data-testid="setup-notice-confirm"]', ['[data-testid="setup"]']) });
  if (state.month_open) out.push({ key: 'month', text: `Monat ${state.month_open.slice(5, 7)}/${state.month_open.slice(0, 4)} abschließen`, go: go('[data-testid="reports-load"]') });
  if (state.notice_repeat?.length) out.push({ key: 'repeat', text: 'Unterweisung wiederholen', go: go('[data-testid="setup-notice-repeat"]', ['[data-testid="setup"]']) });
  if (state.backup_error || state.row_check?.drops?.length || (state.backup_check && (!state.backup_check.ok || state.backup_check.drops?.length)))
    out.push({ key: 'backup', text: 'Sicherung prüfen', go: go('[data-testid="setup-backups"]', ['[data-testid="setup"]', '[data-testid="setup-backups"]']) });
  const soon = (state.former ?? []).filter((f) => f.delete_on && f.delete_on <= berlinDayPlus(today, 14));
  if (soon.length) out.push({ key: 'former', text: `${soon.length} Ehemalige werden bald gelöscht`, go: go('[data-testid="setup-former"]', ['[data-testid="setup"]', '[data-testid="setup-former"]']) });
  // what is open in the work time (D-576): entries from the drivers, disputes, shifts after an exit, leave against the rules
  const wt = state.work_todo;
  if (wt?.records.length) out.push({ key: 'records', text: `Arbeitszeit vom Fahrer übernehmen: ${wt.records.join(', ')}`, go: go('[data-testid="record-gaps"]') });
  if (wt?.disputes.length) out.push({ key: 'disputes', text: `Einwand zur Arbeitszeit: ${wt.disputes.join(', ')}`, go: go('[data-testid="record-gaps"]') });
  if (wt?.after_exit.length) out.push({ key: 'after-exit', text: `Schicht nach dem Austritt: ${wt.after_exit.join(', ')}`, go: go('[data-testid="driver-search"]') });
  if (wt?.leave_rule.length) out.push({ key: 'leave-rule', text: `Urlaubsantrag gegen die Regeln: ${wt.leave_rule.join(', ')}`, go: go('[data-testid="leave-requests"]') });
  return out;
}
/** "Heute zu tun" entries hidden until tomorrow (D-446): key → the day they were hidden. */
const TODO_HIDDEN_KEY = 'liefo-todo-hidden';
function loadTodoHidden(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(TODO_HIDDEN_KEY) ?? '{}') as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function saveTodoHidden(h: Record<string, string>) {
  try {
    localStorage.setItem(TODO_HIDDEN_KEY, JSON.stringify(h));
  } catch {
    /* private mode */
  }
}
const berlinDayPlus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Tables with a driver id, for putting back one driver (D-389). */
const RESTORE_DRIVER_TABLES = new Set(['shift_wishes', 'plan_template', 'wish_patterns', 'driver_prefs', 'driver_lang', 'driver_absences', 'driver_free', 'driver_limits', 'timesheet_acks', 'shift_feedback', 'shift_checkins']);
const PRIVACY_WHAT: Record<string, string> = {
  export: 'Auskunft (Konsole)',
  self_export: 'Auskunft (Fahrer selbst)',
  forget: 'Daten gelöscht',
  forget_auto: 'Daten gelöscht (12 Monate ohne Schicht)',
  worktime: 'Arbeitszeitnachweis heruntergeladen',
  restore: 'Aus Sicherung zurückgeholt',
  record_fix: 'Arbeitszeit nachgetragen',
  payroll_zip: 'Paket fürs Lohnbüro erstellt',
};

/** Long waits at the counter (D-325): a driver arrived at a pickup over 10 minutes ago and the food is not handed over. */
const COUNTER_WAIT_SEC = 10 * 60;
/** From this long the alarm phones hear of it too (D-345), once per stop. */
const COUNTER_ALARM_SEC = 15 * 60;
export function CounterWaits() {
  const b = useBridge();
  const meta = useMeta();
  const now = meta?.now ?? 0;
  const list = useMirror(
    (m) =>
      m.store
        .all('routeStops')
        .filter((st) => st.kind === 'pickup' && st.status === 'arrived' && st.arrivedAt != null)
        .map((st) => {
          const plan = m.store.all('routePlans').find((p) => p.id === st.routePlanId);
          const d = plan ? m.store.get('drivers', plan.driverId) : undefined;
          return {
            id: st.id,
            since: st.arrivedAt as number,
            driverId: d?.id ?? '',
            restaurantId: st.restaurantId,
            driver: d?.firstName ?? 'Fahrer',
            place: m.store.get('restaurants', st.restaurantId)?.name ?? 'Restaurant',
          };
        }),
    [],
  ).filter((x) => now - x.since >= COUNTER_WAIT_SEC);
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const x of list)
      if (now - x.since >= COUNTER_ALARM_SEC && !told.current.has(x.id)) {
        told.current.add(x.id);
        void b.counterAlarm({ stop_id: x.id, driver_id: x.driverId, restaurant_id: x.restaurantId, since_min: Math.floor((now - x.since) / 60) });
      }
  });
  if (!list.length) return null;
  return (
    <p className="counter-wait small" data-testid="counter-waits">
      Lange an der Theke: {list.map((x) => `${x.driver} bei ${x.place} seit ${Math.floor((now - x.since) / 60)} min`).join(' · ')}. Restaurant anrufen oder die Bestellung umplanen.
    </p>
  );
}

/** Screen stays on while this console computes live (D-89). */
function KeepAwake() {
  const w = useWakeLockState();
  if (!wakeLockSupported()) return <p className="muted small">Dieser Browser kann den Bildschirm nicht wach halten. Rechner nicht schlafen lassen, sonst antwortet die API mit 503.</p>;
  return (
    <label className="toggle small" data-testid="keep-awake">
      <input type="checkbox" checked={w.enabled} onChange={(e) => setWakeLock(e.target.checked)} /> Bildschirm wach halten, solange diese Konsole live rechnet
      {w.enabled && <span className="muted"> · {w.held ? 'aktiv' : 'greift, sobald der Tab sichtbar ist'}</span>}
    </label>
  );
}

/** Free plan: 500 000 function calls a month for everything (D-98). The console should stay well below. */
function budgetText(perHour: number | null): string {
  if (perHour === null) return '–';
  const month = perHour * 24 * 30;
  const n = (x: number) => Math.round(x).toLocaleString('de-DE');
  return `≈ ${n(perHour)} pro Stunde · durchgehend so ≈ ${n(month)} im Monat${month > 300_000 ? ' (viel: Free-Plan hat 500 000 für alles)' : ''}`;
}

const RUN_RESULT: Record<string, string> = {
  idle: 'nichts mehr offen',
  deadline: 'läuft weiter',
  budget: 'Rechenzeit voll, läuft weiter',
  browser: 'eine Konsole war aktiv',
  lost: 'Konsole hat übernommen',
  no_live: 'kein Live-Tag',
  error: 'Fehler',
};

/** Server console (D-105): the live day goes on in Supabase while no browser console runs. */
function ServerFallback() {
  const b = useBridge();
  const s = b.server;
  const [err, setErr] = useState<string | null>(null);
  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  let line = '';
  if (s && !s.enabled) line = 'Aus: ohne Konsole antwortet die API mit 503, neue Bestellungen warten (D-52).';
  else if (s) {
    const now = s.active || s.running ? 'Der Server rechnet gerade; „Live starten“ oder Neuladen der Konsole holt den Betrieb zurück. ' : '';
    const last = s.last
      ? `Letzter Lauf ${hhmm(s.last.at)}: ${RUN_RESULT[s.last.result] ?? s.last.result}, ${s.last.calls} Anfrage${s.last.calls === 1 ? '' : 'n'}${s.last.newDay ? ', neuen Tag begonnen' : ''}${s.last.error ? ` (${s.last.error})` : ''}.`
      : 'Bisher kein Lauf.';
    line = now + last;
  }
  return (
    <div className="server-fallback" data-testid="live-server">
      <label className="toggle" title="D-105: läuft als Edge Function in Supabase, gestartet von pg_cron oder einem Aufruf">
        <input
          type="checkbox"
          checked={s?.enabled ?? true}
          disabled={!s}
          onChange={(e) => void b.setServerFallback(e.target.checked).then(setErr)}
          data-testid="live-server-toggle"
        />{' '}
        Server-Notbetrieb: ohne laufende Konsole rechnet der Server weiter, für echte Bestellungen, Tablets und Fahrer-Handys; die simulierte
        Nachfrage pausiert
      </label>
      {line && (
        <p className="muted small" data-testid="live-server-line">
          {line}
        </p>
      )}
      {Object.keys(b.availability).length > 0 && (
        <p className="muted small" data-testid="live-availability" title="Minuten heute; bereit und Ausfall nur 11:00–23:30 (D-111)">
          Heute: {availabilityText(b.availability)}
        </p>
      )}
      {Object.keys(b.availabilityDays).length > 1 && <AvailabilityStrip days={b.availabilityDays} />}
      {b.selftest && (
        <p className={`small ${b.selftest.ok ? 'muted' : 'err'}`} data-testid="live-selftest">
          {selftestLine(b.selftest)}
        </p>
      )}
      {s && s.runs.length > 0 && <ServerRuns runs={s.runs} />}
      {err && <p className="err small">{err}</p>}
    </div>
  );
}

/** Daily self-test at 10:55 (D-106): a reading call through the queue, answered by a console or the server. */
function selftestLine(t: { at: number; answeredAt: number | null; ok: boolean }): string {
  const when = new Date(t.at).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  if (t.answeredAt === null) return `Selbsttest ${when}: noch keine Antwort. Ab 2 min ohne Antwort kommt der Alarm.`;
  const sec = Math.max(0, Math.round((t.answeredAt - t.at) / 100) / 10);
  return `Selbsttest ${when}: ${t.ok ? 'beantwortet' : 'mit Fehler beantwortet'} nach ${String(sec).replace('.', ',')} s.`;
}

/** The last runs of the server console (D-109): what it did and what it cost. */
function ServerRuns({ runs }: { runs: ServerRun[] }) {
  const today = berlinDay(Date.now());
  const n = runs.filter((r) => berlinDay(r.at) === today).length;
  const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  return (
    <details className="server-runs" data-testid="live-server-runs">
      <summary>
        Läufe: {n} heute (je Lauf ein Function-Aufruf), die letzten {runs.length}
      </summary>
      <table className="keys small">
        <thead>
          <tr>
            <th>Start</th>
            <th className="num">Dauer</th>
            <th>Ergebnis</th>
            <th className="num">Anfragen</th>
            <th className="num">Pushes</th>
            <th className="num">Engine-CPU</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.at} className={r.result === 'error' ? 'bad' : ''}>
              <td>{time(r.at)}</td>
              <td className="num">{Math.round((r.endedAt - r.at) / 1000)} s</td>
              <td>
                {RUN_RESULT[r.result] ?? r.result}
                {r.newDay ? ', neuer Tag' : ''}
                {r.error ? ` (${r.error})` : ''}
              </td>
              <td className="num">{r.calls}</td>
              <td className="num">{r.pushes}</td>
              <td className="num">{r.cpuMs} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
