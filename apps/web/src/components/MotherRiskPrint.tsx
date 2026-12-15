const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/** The questions of § 11 (5), (6) MuSchG as they meet delivery work (D-688), with what Liefo knows or plans. */
const ITEMS: [string, string][] = [
  ['§ 11 Abs. 5 Nr. 1, 2', 'Lasten: regelmäßig mehr als 5 kg oder gelegentlich mehr als 10 kg von Hand heben, halten, tragen (Getränkekisten, Thermobox, Großbestellungen)?'],
  ['§ 11 Abs. 5 Nr. 4', 'Häufiges Bücken, Strecken, Hocken oder Zwangshaltungen (Box auf dem Gepäckträger, Treppen ohne Aufzug)?'],
  ['§ 11 Abs. 5 Nr. 5', 'Einsatz auf Beförderungsmitteln: Fahrrad, E-Bike, Roller oder Auto im Straßenverkehr – Sturz- und Unfallgefahr?'],
  ['§ 11 Abs. 5 Nr. 6', 'Ausrutschen, Fallen, Überfälle: Glätte, Dunkelheit, Bargeld bei sich?'],
  ['§ 11 Abs. 5 Nr. 7', 'Schutzausrüstung, deren Tragen belastet (Helm, Warnweste, Regenkleidung)?'],
  ['§ 11 Abs. 6', 'Akkord oder Tempo-Lohn: mehr Geld für mehr Lieferungen, Zeitdruck durch Lieferzeiten?'],
  ['§ 5, § 6', 'Nachts 20–6 Uhr und sonn- und feiertags: in Liefo gesperrt bzw. nur mit ihrer Erklärung'],
  ['§ 6 Abs. 1 Nr. 4', 'Alleinarbeit: Hilfe jederzeit erreichbar (Handy, Notruf an die Disposition)?'],
  ['§ 9 Abs. 3', 'Möglichkeit, sich hinzulegen, hinzusetzen und auszuruhen (Pausenraum, Sitzgelegenheit)?'],
];

/**
 * The risk assessment for a pregnant or nursing driver (D-688), § 10 MuSchG: the questions to answer for her job, the
 * measures and the talk offered to her (§ 10 (2)); kept on file (§ 14). A checklist, not legal advice.
 */
export function MotherRiskPrint({ name, due, generatedAt }: { name: string; due: string | null; generatedAt: number }) {
  return (
    <div className="statement" data-testid="mother-risk-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Checkliste</div>
          <h1>Gefährdungsbeurteilung Mutterschutz – Fahrerin</h1>
          <p>
            {name} · voraussichtliche Entbindung {dmy(due)} · nach § 10 Mutterschutzgesetz, für ihre Tätigkeit im Liefergebiet
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Vorschrift</th>
              <th>Frage</th>
              <th>ja / nein</th>
              <th>Maßnahme</th>
            </tr>
          </thead>
          <tbody>
            {ITEMS.map(([law, q]) => (
              <tr key={law}>
                <td>{law}</td>
                <td>{q}</td>
                <td>☐ ja ☐ nein</td>
                <td>{line}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Ergebnis: ☐ keine Schutzmaßnahmen erforderlich ☐ Umgestaltung der Arbeitsbedingungen ☐ anderer Arbeitsplatz ☐ Beschäftigungsverbot, soweit nötig (§ 13 MuSchG)
        </p>
        <p>Gespräch über weitere Anpassungen angeboten am {line} (§ 10 Abs. 2 MuSchG)</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Die Liste ersetzt keine vollständige Gefährdungsbeurteilung nach § 5 ArbSchG; Arbeitshilfen gibt das Regierungspräsidium. Ergebnis dokumentieren und die Frau informieren (§ 14
          MuSchG). Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
