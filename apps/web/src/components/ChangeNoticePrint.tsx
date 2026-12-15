const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/** A changed term of a contract: what, before, after. */
export interface ChangeItem {
  what: string;
  before: string;
  after: string;
}

/**
 * The written notice of changed terms (D-681), § 3 NachwG: on paper by the day they take effect at the latest, one page
 * per driver; also the letters for the new minimum wage (D-682), where the law changed and the notice is a courtesy.
 * A template, not legal advice.
 */
export function ChangeNoticePrint({ pages, generatedAt, lawOnly = false }: { pages: { name: string; from: string; items: ChangeItem[] }[]; generatedAt: number; lawOnly?: boolean }) {
  return (
    <div className="statement" data-testid="change-notice-print">
      {pages.map((p) => (
        <section key={`${p.name}-${p.from}`} className="st-page" data-testid="change-notice-page">
          <header>
            <div className="st-brand">Liefo · Vorlage</div>
            <p>{line} (Arbeitgeber, Anschrift)</p>
            <p>
              {p.name}, {line} (Anschrift)
            </p>
            <h1>{lawOnly ? 'Mitteilung über Ihren Stundenlohn' : 'Mitteilung über geänderte Vertragsbedingungen'}</h1>
          </header>
          <p>{lawOnly ? `ab ${dmy(p.from)} gilt der neue gesetzliche Mindestlohn. Für Sie ändert sich damit:` : `ab ${dmy(p.from)} gelten für Ihr Arbeitsverhältnis folgende geänderte Bedingungen:`}</p>
          <table className="st-days">
            <thead>
              <tr>
                <th></th>
                <th>bisher</th>
                <th>ab {dmy(p.from)}</th>
              </tr>
            </thead>
            <tbody>
              {p.items.map((x) => (
                <tr key={x.what}>
                  <th>{x.what}</th>
                  <td>{x.before || line}</td>
                  <td>{x.after || line}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Alle anderen Bedingungen bleiben unverändert.</p>
          <p>
            Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
          </p>
          <p>
            Erhalten am {line}: {line} (Unterschrift {p.name})
          </p>
          <footer>
            {lawOnly
              ? 'Ändert sich nur das Gesetz, ist die Mitteilung nach § 3 Abs. 1 Satz 2 NachwG keine Pflicht; sie vermeidet Rückfragen, wenn im Vertrag ein fester Stundenlohn steht. '
              : `Spätestens am ${dmy(p.from)} aushändigen (§ 3 NachwG), im Liefergewerbe auf Papier mit Unterschrift. `}
            Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein Ersatz für eine Rechtsberatung.
          </footer>
        </section>
      ))}
    </div>
  );
}
