import type { SickCert } from '../live/bridge';
import { euro } from '../ui/format';

const dmy = (d: string) => d.split('-').reverse().join('.');
const hours = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} Std.`;

/**
 * The data for the health insurance's Entgeltbescheinigung (D-639) when the six weeks of sick pay end: who, the
 * sickness, the end of the sick pay and the pay of the month before it. Liefo sends nothing; the payroll office
 * sends the certificate by DTA. Uses the month statement's print styles.
 */
export function SickCertPrint({ c, generatedAt }: { c: SickCert; generatedAt: number }) {
  const name = `${c.first_name} ${c.last_name}`.trim() || c.driver_id;
  const month = c.month.split('-').reverse().join('/');
  return (
    <div className="statement" data-testid="sick-cert-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Daten für die Entgeltbescheinigung (Krankengeld)</div>
          <h1>{name}</h1>
          <p>Für das Lohnbüro: Ende der Entgeltfortzahlung nach § 3 EFZG und das Entgelt des Monats vor der Arbeitsunfähigkeit.</p>
        </header>
        <table className="st-days">
          <tbody>
            <tr>
              <th>Personalnummer</th>
              <td>{c.personnel_no ?? '–'}</td>
            </tr>
            <tr>
              <th>Eintritt</th>
              <td>{c.entry ? dmy(c.entry) : '–'}</td>
            </tr>
            <tr>
              <th>Vereinbart pro Woche</th>
              <td>{c.week_min != null ? hours(c.week_min) : '–'}</td>
            </tr>
            <tr>
              <th>Arbeitsunfähig seit</th>
              <td>{dmy(c.sick_from)} (bisher bis {dmy(c.sick_until)}, {c.days} Tage)</td>
            </tr>
            <tr>
              <th>Entgeltfortzahlung bis</th>
              <td>{dmy(c.paid_until)}, ab {dmy(c.unpaid_from)} Krankengeld der Kasse</td>
            </tr>
            <tr>
              <th>Abgerechneter Monat davor</th>
              <td>{month}</td>
            </tr>
            <tr>
              <th>Arbeitstage / Arbeitszeit</th>
              <td>
                {c.work_days} / {hours(c.work_min)}
              </td>
            </tr>
            <tr>
              <th>Brutto ohne Trinkgeld</th>
              <td>{euro(c.gross_cents)}</td>
            </tr>
            <tr>
              <th>Aufstockung Mindestlohn</th>
              <td>{euro(c.topup_cents)}</td>
            </tr>
            <tr>
              <th>Trinkgeld (nicht Arbeitsentgelt)</th>
              <td>{euro(c.tips_cents)}</td>
            </tr>
            <tr>
              <th>Vorerkrankungen 12 Monate</th>
              {/* the sick calls before (D-662) and six new weeks (D-657) */}
              <td data-testid="sick-cert-prior">
                {c.prior?.length ? c.prior.map((p) => `${dmy(p.from)}–${dmy(p.until)} (${p.days} Tage)`).join(', ') : 'keine'}
                {c.renewed ? `; neuer Anspruch nach § 3 Abs. 1 Satz 2 EFZG (${c.renewed === '6m' ? '6 Monate ohne' : '12 Monate seit Beginn'})` : ''}
              </td>
            </tr>
          </tbody>
        </table>
        <footer>Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Netto und Beiträge rechnet das Lohnbüro.</footer>
      </section>
    </div>
  );
}
