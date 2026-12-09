import type { DayReport } from '../ui/dayReport';
import { euro } from '../ui/format';
import { monthSettlement, restaurantDays } from '../ui/settlement';

const monthName = (month: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const min = (v: number | null) => (v === null ? '–' : `${String(v).replace('.', ',')} min`);

/**
 * Month statement per restaurant for print or PDF (D-124): one A4 page each, the month's sums and the days
 * behind them, from the day reports. Only visible when printing; a summary, not an invoice.
 */
export function MonthStatement({ reports, month, generatedAt }: { reports: { day: string; data: DayReport }[]; month: string; generatedAt: number }) {
  const rows = monthSettlement(reports, month);
  const covered = reports.filter((r) => r.day.startsWith(month)).map((r) => r.day).sort();
  return (
    <div className="statement" data-testid="month-statement">
      {rows.map((r) => {
        const days = restaurantDays(reports, month, r.restaurantId);
        const complaints = r.ratings.missing + r.ratings.cold + r.ratings.not_arrived;
        return (
          <section key={r.restaurantId} className="st-page">
            <header>
              <div className="st-brand">Liefo · Abrechnung {monthName(month)}</div>
              <h1>{r.name}</h1>
              <p>
                Tagesberichte {covered.length ? `${dm(covered[0] as string)} bis ${dm(covered[covered.length - 1] as string)}` : '–'} ({covered.length} {covered.length === 1 ? 'Tag' : 'Tage'}); Tage ohne Bericht fehlen.
              </p>
            </header>
            <table className="st-sum">
              <tbody>
                <tr>
                  <th>Tage mit Bestellungen</th>
                  <td>{r.days}</td>
                  <th>Ø Lieferzeit</th>
                  <td>{min(r.avgDeliveryMin)}</td>
                </tr>
                <tr>
                  <th>Bestellungen</th>
                  <td>{r.orders}</td>
                  <th>Ø Fahrer an der Theke</th>
                  <td>{min(r.avgCounterWaitMin)}</td>
                </tr>
                <tr>
                  <th>zugestellt</th>
                  <td>{r.delivered}</td>
                  <th>später fertig als geplant</th>
                  <td>{r.lateReady}</td>
                </tr>
                <tr>
                  <th>storniert / abgelehnt</th>
                  <td>
                    {r.cancelled} / {r.rejected}
                  </td>
                  <th>Kunden: gut / Beschwerde</th>
                  <td>
                    {r.ratings.ok} / {complaints}
                  </td>
                </tr>
              </tbody>
            </table>
            <table className="st-money">
              <tbody>
                <tr>
                  <th>Warenwert zugestellter Bestellungen</th>
                  <td>{euro(r.revenueCents)}</td>
                </tr>
                <tr>
                  <th>Liefergebühren</th>
                  <td>{euro(r.feeCents)}</td>
                </tr>
                <tr>
                  <th>Trinkgeld (an die Fahrer)</th>
                  <td>{euro(r.tipsCents)}</td>
                </tr>
                <tr>
                  <th>davon bar beim Fahrer bezahlt</th>
                  <td>{r.cashCents === undefined ? '–' : euro(r.cashCents)}</td>
                </tr>
              </tbody>
            </table>
            <table className="st-days">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th>Bestellungen</th>
                  <th>zugestellt</th>
                  <th>Warenwert</th>
                  <th>Gebühren</th>
                  <th>Trinkgeld</th>
                  <th>bar</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day}>
                    <td>{dm(d.day)}</td>
                    <td>{d.orders}</td>
                    <td>{d.delivered}</td>
                    <td>{euro(d.revenueCents)}</td>
                    <td>{euro(d.feeCents)}</td>
                    <td>{euro(d.tipsCents)}</td>
                    <td>{d.cashCents === undefined ? '–' : euro(d.cashCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <footer>
              Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus den Tagesberichten der Disposition. Übersicht als Grundlage für die Rechnung, keine Rechnung.
            </footer>
          </section>
        );
      })}
    </div>
  );
}
