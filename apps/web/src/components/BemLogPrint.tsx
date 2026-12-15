import type { BemStep } from '../live/bridge';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The record of a round of the integration management (D-700), § 167 (2) SGB IX: offered, his yes, the talks with the
 * measures agreed and the result. No diagnoses; kept apart from the personnel file and only with his consent.
 */
export function BemLogPrint({ name, round, generatedAt }: { name: string; round: BemStep; generatedAt: number }) {
  return (
    <div className="statement" data-testid="bem-log-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Protokoll</div>
          <h1>Betriebliches Eingliederungsmanagement – Verlauf</h1>
          <p>
            {name} · angeboten {dmy(round.offered)} · {round.answer === 'yes' ? `zugestimmt ${dmy(round.answeredAt)}` : round.answer === 'no' ? `abgelehnt ${dmy(round.answeredAt)}` : 'Antwort offen'}
            {round.closed ? ` · abgeschlossen ${dmy(round.closed)}` : ''}
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Gespräch am</th>
              <th>Vereinbarte Maßnahmen</th>
              <th>Ergebnis</th>
            </tr>
          </thead>
          <tbody>
            {(round.talks ?? []).map((t, i) => (
              <tr key={i}>
                <td>{dmy(t.day)}</td>
                <td>{t.measures}</td>
                <td>{t.result || '–'}</td>
              </tr>
            ))}
            {!(round.talks ?? []).length && (
              <tr>
                <td>{line}</td>
                <td>{line}</td>
                <td>{line}</td>
              </tr>
            )}
          </tbody>
        </table>
        <p>Teilnehmende (mit seiner Zustimmung, z. B. Betriebsrat, Betriebsarzt): {line}</p>
        <p>
          Unterschrift Arbeitgeber {line} &nbsp; Unterschrift Beschäftigter {line}
        </p>
        <footer>
          Keine Diagnosen eintragen. Das BEM ist freiwillig; die Unterlagen getrennt von der Personalakte aufbewahren und nur mit seiner Einwilligung weitergeben (§ 167 Abs. 2 SGB IX).
          Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
