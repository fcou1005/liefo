const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The certificate of parental leave (D-763), § 16 (1) sentence 8 BEEG: the employer certifies the leave asked for, per
 * section, with the day of the request; part-time with us said with its hours.
 */
export function ParentalCertPrint({
  name,
  parts,
  weekMin,
  generatedAt,
}: {
  name: string;
  parts: { from: string; until: string; asked?: string }[];
  weekMin?: number | null;
  generatedAt: number;
}) {
  return (
    <div className="statement" data-testid="parental-cert-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Bescheinigung über die Elternzeit</h1>
          <p>Arbeitgeber (Briefkopf) {line}</p>
        </header>
        <p>
          Hiermit bescheinigen wir {name}, geboren am {line}, nach § 16 Abs. 1 Satz 8 BEEG die Elternzeit für das Kind {line}, geboren am {line}:
        </p>
        <ul data-testid="parental-cert-parts">
          {parts.map((p) => (
            <li key={p.from}>
              vom {dmy(p.from)} bis {dmy(p.until)}
              {p.asked ? ` (verlangt am ${dmy(p.asked)})` : ''}
            </li>
          ))}
        </ul>
        {weekMin ? <p>Während der Elternzeit arbeitet {name} bei uns in Teilzeit mit {String(Math.round((weekMin / 60) * 10) / 10).replace('.', ',')} Stunden in der Woche (§ 15 Abs. 4 BEEG).</p> : null}
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Die Bescheinigung erhält der Beschäftigte, z. B. für die Elterngeldstelle. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
