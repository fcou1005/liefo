import type { RecordLogRow } from '../live/bridge';

/** Every entry by hand of a month to print (D-595): who entered which work time when, asked or disputed, for an audit. */
export function RecordLogPrint({ month, rows, at }: { month: string; rows: RecordLogRow[]; at: number }) {
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  const when = (ms: number) => (ms ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ms) : '');
  return (
    <div className="statement" data-testid="record-log-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Nachträge der Arbeitszeit</div>
          <h1>
            {month.slice(5, 7)}/{month.slice(0, 4)}
          </h1>
          <p>Arbeitszeiten, die nicht aus der App kamen: von der Disposition nachgetragen oder vom Fahrer selbst eingetragen und übernommen.</p>
        </header>
        {rows.length ? (
          <table className="st-days">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Fahrer</th>
                <th>Beginn</th>
                <th>Ende</th>
                <th>Pause</th>
                <th>Eingetragen</th>
                <th>Hinweis</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.day}|${r.driver_id}`}>
                  <td>{dmy(r.day)}</td>
                  <td>{r.name}</td>
                  <td>{hm(r.start)}</td>
                  <td>{hm(r.end)}</td>
                  <td>{r.brk} min</td>
                  <td>
                    {when(r.at)} {r.by}
                  </td>
                  <td>
                    {[
                      r.asked ? 'vom Fahrer eingetragen' : '',
                      r.disputed ? `Einwand: ${r.disputed.reason}` : '',
                      r.resolved ? (r.resolved.answer === 'fixed' ? 'korrigiert' : `bleibt${r.resolved.text ? `: ${r.resolved.text}` : ''}`) : '',
                    ]
                      .filter(Boolean)
                      .join('; ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Keine Nachträge in diesem Monat.</p>
        )}
        <footer>Erstellt {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(at)} aus Liefo.</footer>
      </section>
    </div>
  );
}
