import { euro } from '../ui/format';
import type { WorkCertMonth } from './WorkCertPrint';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';
const mon = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;

/**
 * The data for the Entgeltbescheinigung Mutterschaftsgeld and the employer's Zuschuss (D-713), §§ 20, 21 MuSchG: the last
 * three billed months before the protective period, gross from Liefo, net from the payroll office. The Zuschuss per day is
 * the net per calendar day above 13 €; U2 refunds it.
 */
export function MaternityPayPrint({ name, personnelNo, due, months, generatedAt }: { name: string; personnelNo: string | null; due: string; months: WorkCertMonth[]; generatedAt: number }) {
  const start = new Date(`${due}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 42);
  const sum = months.reduce((a, m) => a + m.gross_cents, 0);
  return (
    <div className="statement" data-testid="maternity-pay-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · für das Lohnbüro</div>
          <h1>Daten Entgeltbescheinigung Mutterschaftsgeld</h1>
          <p>
            {name}
            {personnelNo ? ` · Personalnummer ${personnelNo}` : ''} · Entbindung voraussichtlich {dmy(due)} · Schutzfrist ab {dmy(start.toISOString().slice(0, 10))}
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Monat</th>
              <th>Tage</th>
              <th>Brutto (ohne Trinkgeld)</th>
              <th>Netto (Lohnbüro)</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{mon(m.month)}</td>
                <td>{m.days}</td>
                <td>{euro(m.gross_cents)}</td>
                <td>{line}</td>
              </tr>
            ))}
            <tr>
              <td>Summe</td>
              <td>{months.reduce((a, m) => a + m.days, 0)}</td>
              <td>{euro(sum)}</td>
              <td>{line}</td>
            </tr>
          </tbody>
        </table>
        {months.length < 3 && <p>Weniger als drei abgerechnete Monate vor der Schutzfrist: Berechnung mit dem Lohnbüro klären (§ 21 MuSchG).</p>}
        <p>Netto je Kalendertag: {line} € &nbsp; Zuschuss je Kalendertag = Netto je Kalendertag − 13,00 €: {line} €</p>
        <footer>
          Die Entgeltbescheinigung geht elektronisch aus dem Lohnprogramm an die Krankenkasse; diese Liste dient zum Abgleich. Den Zuschuss erstattet die U2 voll. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
