const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const line = '____________________________';
const stamp = (at: number) => new Date(at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });

/**
 * A Sunday or holiday in pregnancy (D-680): the notice to the supervisory authority before it (§ 27 (1) 2 b MuSchG) and
 * her own declaration to sign (§ 6 (1) 2 MuSchG), both on paper before the shift is confirmed. A template, not legal advice.
 */
export function MotherSundayPrint({ name, day, fromMin, toMin, due, generatedAt }: { name: string; day: string; fromMin: number; toMin: number; due: string | null; generatedAt: number }) {
  return (
    <div className="statement" data-testid="mother-sunday-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <p>{line} (Arbeitgeber, Anschrift)</p>
          <p>An das Regierungspräsidium {line} (Aufsichtsbehörde Mutterschutz)</p>
          <h1>Benachrichtigung über Sonn- und Feiertagsarbeit einer schwangeren Frau</h1>
        </header>
        <p>nach § 27 Abs. 1 Nr. 2 b Mutterschutzgesetz teilen wir mit, dass wir beabsichtigen, folgende Mitarbeiterin an einem Sonn- oder Feiertag zu beschäftigen:</p>
        <table className="st-days">
          <tbody>
            <tr>
              <th>Name, Geburtsdatum</th>
              <td>
                {name}, {line}
              </td>
            </tr>
            <tr>
              <th>Voraussichtlicher Entbindungstermin</th>
              <td>{dmy(due)}</td>
            </tr>
            <tr>
              <th>Tätigkeit</th>
              <td>Fahrerin, Auslieferung von Speisen</td>
            </tr>
            <tr>
              <th>Tag und Zeit</th>
              <td>
                {dmy(day)}, {hm(fromMin)}–{hm(toMin)} Uhr
              </td>
            </tr>
            <tr>
              <th>Ausnahme vom Sonntagsverbot</th>
              <td>§ 10 Arbeitszeitgesetz: {line}</td>
            </tr>
            <tr>
              <th>Ersatzruhetag in der Woche</th>
              <td>{line} (im Anschluss an mindestens 11 Stunden Nachtruhe)</td>
            </tr>
            <tr>
              <th>Gefährdung durch Alleinarbeit ausgeschlossen durch</th>
              <td>{line}</td>
            </tr>
          </tbody>
        </table>
        <p>Die Erklärung der Mitarbeiterin liegt bei.</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Vor der Beschäftigung unverzüglich an die Aufsichtsbehörde schicken (in Baden-Württemberg das Regierungspräsidium). Erstellt {stamp(generatedAt)} aus Liefo. Kein Ersatz für eine
          Rechtsberatung.
        </footer>
      </section>
      <section className="st-page" data-testid="mother-sunday-declaration">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Erklärung zur Sonn- und Feiertagsarbeit</h1>
        </header>
        <p>
          Ich, {name}, erkläre mich ausdrücklich bereit, am {dmy(day)} von {hm(fromMin)} bis {hm(toMin)} Uhr zu arbeiten (§ 6 Abs. 1 Satz 2 Nr. 1 Mutterschutzgesetz).
        </p>
        <p>Mir ist bekannt, dass ich diese Erklärung jederzeit mit Wirkung für die Zukunft widerrufen kann. Dann darf ich an Sonn- und Feiertagen nicht mehr beschäftigt werden.</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift {line}
        </p>
        <footer>Original beim Arbeitgeber aufbewahren, eine Kopie an die Aufsichtsbehörde. Erstellt {stamp(generatedAt)} aus Liefo.</footer>
      </section>
    </div>
  );
}
