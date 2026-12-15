import { euro } from '../ui/format';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The written terms of a contract (D-665), § 2 NachwG, filled from what Liefo knows; the rest is left as lines to
 * fill in by hand. For delivery work the terms go out signed on paper. A draft for the employer, not legal advice.
 */
export function ContractTermsPrint({
  name,
  entry,
  probation,
  contractEnd,
  weekHours,
  daysPerWeek,
  wageCents,
  leaveDays,
  generatedAt,
}: {
  name: string;
  entry: string | null;
  probation: string | null;
  contractEnd: string | null;
  weekHours: string;
  daysPerWeek: number | null;
  wageCents: number;
  leaveDays: number;
  generatedAt: number;
}) {
  const rows: [string, string][] = [
    ['Arbeitgeber (Name, Anschrift)', line],
    ['Arbeitnehmer (Name, Anschrift)', `${name}, ${line}`],
    ['Beginn', dmy(entry)],
    ['Befristet bis', contractEnd ? `${dmy(contractEnd)} (vor Arbeitsbeginn von beiden unterschreiben, § 14 Abs. 4 TzBfG)` : 'unbefristet'],
    ['Probezeit bis', probation ? `${dmy(probation)} (Kündigungsfrist zwei Wochen, § 622 Abs. 3 BGB)` : 'keine'],
    ['Arbeitsort und Tätigkeit', `Fahrer/in im Liefergebiet, Auslieferung von Speisen; ${line}`],
    ['Arbeitszeit', `${weekHours || line} Stunden pro Woche${daysPerWeek ? ` an ${daysPerWeek} Tagen` : ''}, in Schichten nach Schichtplan; Ruhepausen und Ruhezeiten nach Arbeitszeitgesetz`],
    ['Entgelt', `${euro(wageCents)} pro Stunde brutto, Zuschläge und Trinkgeld laut Abrechnung; fällig ${line}, Zahlung per Überweisung`],
    ['Überstunden', line],
    ['Urlaub', `${leaveDays} Arbeitstage im Kalenderjahr`],
    ['Fortbildung, Altersversorgung', line],
    ['Kündigung', 'schriftlich (§ 623 BGB), Fristen nach § 622 BGB; Kündigungsschutzklage binnen drei Wochen nach Zugang (§ 4 KSchG)'],
    ['Tarifverträge, Betriebsvereinbarungen', line],
  ];
  return (
    <div className="statement" data-testid="contract-terms-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Entwurf aus den gespeicherten Daten</div>
          <h1>Niederschrift der wesentlichen Vertragsbedingungen</h1>
          <p>Nach § 2 Nachweisgesetz. Bitte vollständig ausfüllen, von Arbeitgeber und Arbeitnehmer unterschreiben und spätestens am ersten Arbeitstag aushändigen.</p>
        </header>
        <table className="st-days">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <th>{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Ort, Datum {line} &nbsp; Arbeitgeber {line} &nbsp; Arbeitnehmer {line}
        </p>
        <footer>Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein Ersatz für eine Rechtsberatung.</footer>
      </section>
    </div>
  );
}
