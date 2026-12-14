import type { Instruction } from '../live/bridge';

const dmy = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);
const dmyhm = (ms: number) =>
  new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);

/**
 * Proof of instruction for one driver to print (D-484), § 12 ArbSchG: the important notices for him with the day sent
 * and when he confirmed them in the app, and lines to sign. Uses the month statement's print styles.
 */
export function InstructionPrint({ name, list, generatedAt }: { name: string; list: (Instruction & { confirmedAt: number | null })[]; generatedAt: number }) {
  return (
    <div className="statement" data-testid="instruction-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Nachweis der Unterweisungen</div>
          <h1>{name}</h1>
          <p>Wichtige Nachrichten der Disposition, die der Fahrer in der App bestätigt hat oder noch bestätigen muss.</p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>gesendet</th>
              <th>Unterweisung</th>
              <th>bestätigt in der App</th>
            </tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id}>
                <td>{dmy(x.at)}</td>
                <td>{x.text}</td>
                <td>{x.confirmedAt ? dmyhm(x.confirmedAt) : 'offen'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="st-sign">Datum, Unterschrift Fahrer: ______________________________</p>
        <p className="st-sign">Datum, Unterschrift Disposition: ______________________________</p>
        <footer>Erstellt {dmyhm(generatedAt)} aus Liefo.</footer>
      </section>
    </div>
  );
}
