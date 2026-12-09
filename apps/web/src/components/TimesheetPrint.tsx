import type { DayReport } from '../ui/dayReport';
import { euro } from '../ui/format';
import { ackText, timesheet, type TimesheetAckView, type TimesheetDay } from '../ui/timesheet';

const monthName = (month: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const h = (v: number) => `${String(v).replace('.', ',')} h`;
const STATUS: Record<NonNullable<TimesheetDay['plan']>['status'], string> = { on_time: 'pünktlich', late: 'später', missing: 'nicht erschienen', cancelled: 'abgesagt' };

/**
 * Timesheet per driver for print or PDF (D-138): one A4 page each, the month's sums and the days behind them,
 * planned against driven. Uses the month statement's print styles; a basis for the payroll, not one.
 */
export function TimesheetPrint({ reports, month, generatedAt, acks = [] }: { reports: { day: string; data: DayReport }[]; month: string; generatedAt: number; acks?: TimesheetAckView[] }) {
  const rows = timesheet(reports, month, acks);
  const covered = reports.filter((r) => r.day.startsWith(month)).map((r) => r.day).sort();
  return (
    <div className="statement" data-testid="timesheet-print">
      {rows.map((r) => (
        <section key={r.name} className="st-page">
          <header>
            <div className="st-brand">Liefo · Stundenzettel {monthName(month)}</div>
            <h1>{r.name}</h1>
            <p>
              Tagesberichte {covered.length ? `${dm(covered[0] as string)} bis ${dm(covered[covered.length - 1] as string)}` : '–'} ({covered.length} {covered.length === 1 ? 'Tag' : 'Tage'}); Tage ohne Bericht fehlen.
            </p>
          </header>
          <table className="st-sum">
            <tbody>
              <tr>
                <th>Tage gefahren</th>
                <td>{r.days}</td>
                <th>zugestellt</th>
                <td>{r.delivered}</td>
              </tr>
              <tr>
                <th>Stunden geplant</th>
                <td>{h(r.plannedHours)}</td>
                <th>Stunden gefahren</th>
                <td>{h(r.drivenHours)}</td>
              </tr>
              <tr>
                <th>Pausen</th>
                <td>{h(r.breakHours)}</td>
                <th>ohne Pausen</th>
                <td>{h(Math.round((r.drivenHours - r.breakHours) * 10) / 10)}</td>
              </tr>
              <tr>
                <th>später gestartet</th>
                <td>{r.lateStarts}</td>
                <th>nicht erschienen</th>
                <td>{r.missed}</td>
              </tr>
            </tbody>
          </table>
          <table className="st-money">
            <tbody>
              <tr>
                <th>Verdienst nach Tarif, inkl. Trinkgeld</th>
                <td>{euro(r.payCents)}</td>
              </tr>
              <tr>
                <th>davon Trinkgeld</th>
                <td>{euro(r.tipsCents)}</td>
              </tr>
              {r.bonusCents > 0 && (
                <tr>
                  <th>Zuschläge für offene Schichten, zusätzlich</th>
                  <td>{euro(r.bonusCents)}</td>
                </tr>
              )}
              <tr>
                <th>bar kassiert / abgegeben</th>
                <td>
                  {euro(r.cashCents)} / {euro(r.handedCents)}
                </td>
              </tr>
            </tbody>
          </table>
          <table className="st-days">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Schicht geplant</th>
                <th>Start</th>
                <th>Stunden</th>
                <th>Pause</th>
                <th>zugestellt</th>
                <th>Verdienst</th>
                <th>bar / abgegeben</th>
              </tr>
            </thead>
            <tbody>
              {r.perDay.map((d) => (
                <tr key={d.day}>
                  <td>{dm(d.day)}</td>
                  <td>{d.plan ? `${hhmm(d.plan.from)}–${hhmm(d.plan.to)}` : '–'}</td>
                  <td>{d.plan ? `${STATUS[d.plan.status]}${d.plan.startMin !== null && d.plan.status !== 'cancelled' ? ` ${hhmm(d.plan.startMin)}` : ''}` : '–'}</td>
                  <td>{d.hours ? h(d.hours) : '–'}</td>
                  <td>{d.breakMin === null ? '–' : `${d.breakMin} min`}</td>
                  <td>{d.delivered}</td>
                  <td>
                    {euro(d.payCents)}
                    {d.bonusCents ? ` + ${euro(d.bonusCents)}` : ''}
                  </td>
                  <td>{d.cashCents === null ? '–' : `${euro(d.cashCents)} / ${d.handedCents === null ? '–' : euro(d.handedCents)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p data-testid="timesheet-ack">Vom Fahrer: {ackText(r)}</p>
          <footer>
            Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus den Tagesberichten der Disposition. Grundlage für die Lohnabrechnung, keine Lohnabrechnung.
          </footer>
        </section>
      ))}
    </div>
  );
}
