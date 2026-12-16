import type { AccidentView } from '../live/bridge';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * What the accident report to the Berufsgenossenschaft needs (D-777), § 193 SGB VII: the emergency call with its time and
 * place, the sick call, the driver's own word and the deadline; what happened is filled in by hand before it goes out.
 */
export function AccidentPrint({ name, accident, generatedAt }: { name: string; accident: AccidentView; generatedAt: number }) {
  const at = accident.sos_at != null ? new Date(accident.sos_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : dmy(accident.sos_day);
  return (
    <div className="statement" data-testid="accident-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Unfallanzeige – Angaben zum Ausfüllen</h1>
          <p>Unternehmen (Name, Anschrift, Mitgliedsnummer der Berufsgenossenschaft) {line}</p>
        </header>
        <table className="st-table" data-testid="accident-facts">
          <tbody>
            <tr>
              <td>Versicherte Person</td>
              <td>{name}</td>
            </tr>
            <tr>
              <td>Notruf aus der Fahrer-App</td>
              <td>{at}</td>
            </tr>
            <tr>
              <td>Ort beim Notruf</td>
              <td>{accident.lat != null && accident.lng != null ? `${accident.lat.toFixed(5)}, ${accident.lng.toFixed(5)} (openstreetmap.org/?mlat=${accident.lat.toFixed(5)}&mlon=${accident.lng.toFixed(5)})` : 'nicht übermittelt'}</td>
            </tr>
            <tr>
              <td>Arbeitsunfähig ab</td>
              <td>
                {dmy(accident.sick_from)} ({accident.days} Tage)
              </td>
            </tr>
            <tr>
              <td>Angabe des Fahrers in der App</td>
              <td>{accident.said === 'yes' ? 'Arbeits- oder Wegeunfall' : accident.said === 'no' ? 'kein Arbeitsunfall' : 'keine Angabe'}</td>
            </tr>
            <tr>
              <td>Anzeige erstatten bis</td>
              <td data-testid="accident-by">{dmy(accident.by)}</td>
            </tr>
          </tbody>
        </table>
        <p>Unfallhergang (wo, was, wie – möglichst mit seinen Worten) {line}</p>
        <p>{line}{line}</p>
        <p>Verletzte Körperteile, Art der Verletzung {line}</p>
        <p>Zeugen {line} &nbsp; Erstbehandlung (Durchgangsarzt, Krankenhaus) {line}</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Unternehmen {line} &nbsp; Betriebsrat (falls vorhanden) {line}
        </p>
        <footer>
          Die Anzeige geht mit dem Formular bzw. im Online-Portal der Berufsgenossenschaft binnen drei Tagen, nachdem das Unternehmen von der
          Arbeitsunfähigkeit über drei Tage erfährt (§ 193 Abs. 4 SGB VII). Der Fahrer kann eine Kopie verlangen. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
