import type { DayReport } from '../ui/dayReport';
import { euro } from '../ui/format';
import { timesheet } from '../ui/timesheet';

const monthName = (month: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;

/**
 * Cash of a month per driver for print (D-432): one page each, the days with cash taken and handed over, what is
 * still open, and lines to sign. Uses the month statement's print styles.
 */
export function CashMonthPrint({ reports, month, generatedAt }: { reports: { day: string; data: DayReport }[]; month: string; generatedAt: number }) {
  const rows = timesheet(reports, month).filter((r) => r.perDay.some((d) => d.cashCents !== null && d.cashCents > 0));
  return (
    <div className="statement" data-testid="cash-month-print">
      {rows.map((r) => {
        const days = r.perDay.filter((d) => d.cashCents !== null && d.cashCents > 0);
        const taken = days.reduce((a, d) => a + (d.cashCents ?? 0), 0);
        const handed = days.reduce((a, d) => a + (d.handedCents ?? 0), 0);
        return (
          <section key={r.name} className="st-page">
            <header>
              <div className="st-brand">Liefo · Bargeld {monthName(month)}</div>
              <h1>{r.name}</h1>
              <p>Bar kassiert bei Zustellungen und an die Disposition abgegeben, nach den Tagesberichten.</p>
            </header>
            <table className="st-days">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th>kassiert</th>
                  <th>abgegeben</th>
                  <th>offen</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day}>
                    <td>{dm(d.day)}</td>
                    <td>{euro(d.cashCents ?? 0)}</td>
                    <td>{d.handedCents === null ? '–' : euro(d.handedCents)}</td>
                    <td>{euro((d.cashCents ?? 0) - (d.handedCents ?? 0))}</td>
                  </tr>
                ))}
                <tr>
                  <th>Summe</th>
                  <th>{euro(taken)}</th>
                  <th>{euro(handed)}</th>
                  <th data-testid="cash-print-open">{euro(taken - handed)}</th>
                </tr>
              </tbody>
            </table>
            <p className="st-sign">
              Fahrer: ______________________________ &nbsp;&nbsp; Disposition: ______________________________
              <br />
              Ort, Datum: ______________________________
            </p>
            <footer>Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })} mit Liefo.</footer>
          </section>
        );
      })}
      {rows.length === 0 && <p>Im Monat keine Barzahlung.</p>}
    </div>
  );
}
