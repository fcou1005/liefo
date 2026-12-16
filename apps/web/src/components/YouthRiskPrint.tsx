const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The risk assessment for a young driver (D-727), § 28a JArbSchG: before the start and when the work changes, with the
 * instruction before the start and every half year (§ 29). The hazards of delivering to tick, measures to write.
 */
export function YouthRiskPrint({ name, born, entry, done, generatedAt }: { name: string; born: string | null; entry: string | null; done: string | null; generatedAt: number }) {
  const rows = [
    'Straßenverkehr: Route, Tempo, Fahrradwege, Dunkelheit',
    'Fahrzeug: Bremsen, Licht, Helm, Reflektoren, Akku',
    'Wetter: Regen, Glätte, Hitze – wann nicht gefahren wird',
    'Lasten: Gewicht und Sitz der Liefertasche, Treppen',
    'Kundschaft und Bargeld: Streit, Überfall, Hunde',
    'Arbeitszeit, Pausen und Nachtruhe (Liefo prüft sie beim Planen)',
    'Erstuntersuchung und Nachuntersuchung (§§ 32, 33 JArbSchG)',
  ];
  return (
    <div className="statement" data-testid="youth-risk-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Gefährdungsbeurteilung Jugendliche (§ 28a JArbSchG)</h1>
          <p>
            {name}
            {born ? ` · geboren ${born.slice(5, 7)}/${born.slice(0, 4)}` : ''}
            {entry ? ` · Beginn ${dmy(entry)}` : ''}
            {done ? ` · erstellt ${dmy(done)}` : ''}
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Gefährdung</th>
              <th>Maßnahme</th>
              <th>erledigt</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r}>
                <td>{r}</td>
                <td>{line}</td>
                <td>☐</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Unterweisung vor dem Start am {line} · wiederholen spätestens nach sechs Monaten (§ 29 Abs. 2 JArbSchG)</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Vor Beginn der Beschäftigung und bei wesentlicher Änderung der Arbeit beurteilen. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
