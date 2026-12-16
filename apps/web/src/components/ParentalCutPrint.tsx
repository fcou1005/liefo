const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The declaration that cuts the leave for parental leave (D-742), § 17 (1) BEEG: a twelfth for each full calendar month,
 * declared to the driver; not where he works part-time with us in the leave.
 */
export function ParentalCutPrint({ name, parts, cut, generatedAt }: { name: string; parts: { from: string; until: string }[]; cut: Record<string, number>; generatedAt: number }) {
  const days = (d: number) => String(d).replace('.', ',');
  return (
    <div className="statement" data-testid="parental-cut-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Kürzung des Erholungsurlaubs wegen Elternzeit</h1>
          <p>Arbeitgeber (Briefkopf) {line}</p>
        </header>
        <p>An {name}</p>
        <p>
          Sie nehmen Elternzeit {parts.map((p) => `vom ${dmy(p.from)} bis ${dmy(p.until)}`).join(' und ')}. Hiermit erklären wir nach § 17 Abs. 1 Satz 1 BEEG, dass wir Ihren Erholungsurlaub für
          jeden vollen Kalendermonat der Elternzeit um ein Zwölftel kürzen:
        </p>
        <ul data-testid="parental-cut-lines">
          {Object.entries(cut).map(([y, d]) => (
            <li key={y}>
              {y}: {days(d)} {d === 1 ? 'Urlaubstag' : 'Urlaubstage'}
            </li>
          ))}
        </ul>
        <p>Die Kürzung gilt nicht, soweit Sie während der Elternzeit bei uns in Teilzeit arbeiten (§ 17 Abs. 1 Satz 2 BEEG).</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <p>
          Erhalten am {line} &nbsp; Unterschrift {line}
        </p>
        <footer>
          Die Erklärung muss dem Beschäftigten zugehen; ein Exemplar mit Empfangsbestätigung aufbewahren. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
