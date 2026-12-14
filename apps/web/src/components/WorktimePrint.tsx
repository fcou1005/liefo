/** One driver's work times of a span to print with signatures (D-552), § 17 MiLoG. */
export function WorktimePrint({ name, rows, from, to, at }: { name: string; rows: { day: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[]; from: string; to: string; at: number }) {
  const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  return (
    <div className="statement" data-testid="worktime-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Arbeitszeitnachweis (§ 17 MiLoG)</div>
          <h1>{name}</h1>
          <p>
            {dmy(from)} bis {dmy(to)} aus den Tagesberichten
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Datum</th>
              <th>Beginn</th>
              <th>Ende</th>
              <th>Pause</th>
              <th>Arbeitszeit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <td>{dmy(r.day)}</td>
                <td>{hm(r.start_min)}</td>
                <td>{hm(r.end_min)}</td>
                <td>{r.break_min} min</td>
                <td>{(Math.round(r.work_min / 6) / 10).toString().replace('.', ',')} h</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Summe: {(Math.round(rows.reduce((a, r) => a + r.work_min, 0) / 6) / 10).toString().replace('.', ',')} h</p>
        <p className="st-sign">Datum, Unterschrift Fahrer: ______________________________</p>
        <p className="st-sign">Datum, Unterschrift Arbeitgeber: ______________________________</p>
        <footer>Erstellt {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(at)} aus Liefo.</footer>
      </section>
    </div>
  );
}
