const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The notice to the supervisory authority that a woman is pregnant or nursing (D-706), § 27 (1) 1 MuSchG: without delay;
 * in Baden-Württemberg the Regierungspräsidium, also by its online form. What Liefo knows filled in, the rest to write.
 */
export function MotherReportPrint({
  name,
  born,
  due,
  nursingUntil,
  weekHours,
  sundays,
  riskDone,
  generatedAt,
}: {
  name: string;
  born: string | null;
  due: string | null;
  nursingUntil: string | null;
  weekHours: string;
  sundays: boolean;
  riskDone: string | null;
  generatedAt: number;
}) {
  return (
    <div className="statement" data-testid="mother-report-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Benachrichtigung nach § 27 Abs. 1 Mutterschutzgesetz</h1>
          <p>An das Regierungspräsidium – Mutterschutz (Baden-Württemberg) · {line}</p>
        </header>
        <table className="st-days">
          <tbody>
            <tr>
              <td>Arbeitgeber (Name, Anschrift, Telefon)</td>
              <td>{line}</td>
            </tr>
            <tr>
              <td>Name der Frau</td>
              <td>{name}</td>
            </tr>
            <tr>
              <td>Geburtsdatum</td>
              <td>{born ? `${born.slice(5, 7)}/${born.slice(0, 4)}, Tag: ____` : line}</td>
            </tr>
            <tr>
              <td>{nursingUntil ? 'stillt bis voraussichtlich' : 'voraussichtlicher Entbindungstermin'}</td>
              <td>{nursingUntil ? dmy(nursingUntil) : dmy(due)}</td>
            </tr>
            <tr>
              <td>Tätigkeit</td>
              <td>Auslieferung von Speisen mit Fahrrad, E-Bike, Roller oder Auto</td>
            </tr>
            <tr>
              <td>Arbeitszeit pro Woche</td>
              <td>{weekHours ? `${weekHours} Stunden` : line}</td>
            </tr>
            <tr>
              <td>Nachtarbeit 20–6 Uhr</td>
              <td>nein (in Liefo gesperrt)</td>
            </tr>
            <tr>
              <td>Sonn- und Feiertagsarbeit</td>
              <td>{sundays ? 'ja, nur mit ihrer Erklärung (§ 6 MuSchG)' : 'nein'}</td>
            </tr>
            <tr>
              <td>Gefährdungsbeurteilung angepasst</td>
              <td>{riskDone ? `ja, am ${dmy(riskDone)}` : '☐ ja ☐ nein'}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Unverzüglich nach ihrer Mitteilung senden (§ 27 Abs. 1 Nr. 1 MuSchG). Anderen nicht unbefugt weitergeben. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
