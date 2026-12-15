const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';
const n = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');

/**
 * The leave certificate at the exit (D-707), § 6 (2) BUrlG: the leave granted or paid out in the calendar year, for the
 * next employer, so leave is not given twice (§ 6 (1)).
 */
export function LeaveCertPrint({
  name,
  entry,
  exit,
  year,
  perWeek,
  entitled,
  taken,
  payout,
  generatedAt,
}: {
  name: string;
  entry: string | null;
  exit: string;
  year: number;
  perWeek: number;
  entitled: number;
  taken: number;
  payout: number | null;
  generatedAt: number;
}) {
  return (
    <div className="statement" data-testid="leave-cert-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Bescheinigung</div>
          <h1>Urlaubsbescheinigung nach § 6 Abs. 2 Bundesurlaubsgesetz</h1>
          <p>Arbeitgeber {line}</p>
        </header>
        <table className="st-days">
          <tbody>
            <tr>
              <td>Name</td>
              <td>{name}</td>
            </tr>
            <tr>
              <td>Beschäftigt</td>
              <td>
                {entry ? `vom ${dmy(entry)} ` : ''}bis {dmy(exit)}
              </td>
            </tr>
            <tr>
              <td>Arbeitstage pro Woche</td>
              <td>{perWeek ? n(perWeek) : line}</td>
            </tr>
            <tr>
              <td>Urlaubsanspruch {year} bei uns</td>
              <td>{n(entitled)} Tage</td>
            </tr>
            <tr>
              <td>davon gewährt</td>
              <td>{n(taken)} Tage</td>
            </tr>
            <tr>
              <td>davon abgegolten</td>
              <td>{payout ? `${n(payout)} Tage` : '0 Tage'}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Beim Ausscheiden aushändigen. Der neue Arbeitgeber rechnet den hier gewährten oder abgegoltenen Urlaub an (§ 6 Abs. 1 BUrlG). Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
