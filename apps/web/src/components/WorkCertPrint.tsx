import { euro } from '../ui/format';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';
const mon = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;

/** One month for the certificate: worked days and hours, gross pay without tips but with the top-up. */
export interface WorkCertMonth {
  month: string;
  days: number;
  hours: number;
  gross_cents: number;
}

/**
 * The data of the Arbeitsbescheinigung (D-695), § 312 SGB III, for the payroll office: since 2023 it goes to the job
 * agency electronically (BEA) from the payroll software; this is the basis to check it against. Full months of the last
 * year before the exit; what Liefo does not know stays a line to fill in.
 */
export function WorkCertPrint({
  name,
  personnelNo,
  entry,
  exit,
  weekHours,
  months,
  payoutDays,
  generatedAt,
}: {
  name: string;
  personnelNo: string | null;
  entry: string | null;
  exit: string;
  weekHours: string;
  months: WorkCertMonth[];
  payoutDays: number | null;
  generatedAt: number;
}) {
  const sum = months.reduce((a, m) => ({ days: a.days + m.days, hours: a.hours + m.hours, gross: a.gross + m.gross_cents }), { days: 0, hours: 0, gross: 0 });
  const h = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  return (
    <div className="statement" data-testid="work-cert-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Daten für das Lohnbüro</div>
          <h1>Daten für die Arbeitsbescheinigung</h1>
          <p>
            {name}
            {personnelNo ? ` · Personalnummer ${personnelNo}` : ''} · nach § 312 SGB III
          </p>
        </header>
        <table className="st-days">
          <tbody>
            <tr>
              <th>Beschäftigt</th>
              <td>
                {dmy(entry)} bis {dmy(exit)}
              </td>
            </tr>
            <tr>
              <th>Tätigkeit</th>
              <td>Fahrer/in, Auslieferung von Speisen</td>
            </tr>
            <tr>
              <th>Vereinbarte Arbeitszeit</th>
              <td>{weekHours ? `${weekHours} Stunden pro Woche` : line}</td>
            </tr>
            <tr>
              <th>Beendet durch</th>
              <td>☐ Kündigung Arbeitgeber ☐ Kündigung Arbeitnehmer ☐ Aufhebungsvertrag ☐ Befristung · Kündigung vom {line}, zugegangen am {line}</td>
            </tr>
            <tr>
              <th>Urlaubsabgeltung</th>
              <td>{payoutDays ? `${String(payoutDays).replace('.', ',')} Tage` : 'keine'}</td>
            </tr>
          </tbody>
        </table>
        <h2>Abgerechnete Monate vor dem Austritt</h2>
        <table className="st-days" data-testid="work-cert-months">
          <thead>
            <tr>
              <th>Monat</th>
              <th>Arbeitstage</th>
              <th>Stunden</th>
              <th>Brutto</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{mon(m.month)}</td>
                <td>{m.days}</td>
                <td>{h(m.hours)}</td>
                <td>{euro(m.gross_cents)}</td>
              </tr>
            ))}
            <tr>
              <th>Summe</th>
              <th>{sum.days}</th>
              <th>{h(sum.hours)}</th>
              <th>{euro(sum.gross)}</th>
            </tr>
          </tbody>
        </table>
        <footer>
          Brutto ohne Trinkgeld, mit Aufstockung auf den Mindestlohn, aus den Tagesberichten – mit der Lohnabrechnung abgleichen. Volle Abrechnungsmonate der letzten 12 Monate; mit weniger
          als 150 Tagen mit Entgelt die letzten 24 Monate. Die Bescheinigung selbst geht seit 2023 elektronisch über BEA aus dem Lohnprogramm an die Agentur für Arbeit. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
