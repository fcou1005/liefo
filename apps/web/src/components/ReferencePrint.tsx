const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * A simple reference (D-708), § 109 (1) GewO: kind and length of the work, no rating of performance or conduct. Who asks
 * for a qualified one gets it written by hand. No reason for the end, no hint at sickness or the works council.
 */
export function ReferencePrint({ name, entry, exit, vehicle, generatedAt }: { name: string; entry: string | null; exit: string; vehicle: string | null; generatedAt: number }) {
  return (
    <div className="statement" data-testid="reference-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>Arbeitszeugnis</h1>
          <p>Arbeitgeber (Briefkopf) {line}</p>
        </header>
        <p>
          {name}, geboren am {line}, war {entry ? `vom ${dmy(entry)}` : `seit ${line}`} bis zum {dmy(exit)} in unserem Betrieb als Auslieferungsfahrer/in beschäftigt.
        </p>
        <p>Zu den Aufgaben gehörten:</p>
        <ul>
          <li>Abholung der Bestellungen in den Partnerrestaurants und Zustellung an die Kundschaft{vehicle ? ` mit ${vehicle}` : ''}</li>
          <li>Übergabe der Bestellungen, auch mit Barzahlung und Abrechnung des Bargelds</li>
          <li>Einhaltung der Hygiene- und Sicherheitsvorgaben bei Transport und Übergabe</li>
          <li>Abstimmung mit der Disposition über die Fahrer-App</li>
        </ul>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift {line}
        </p>
        <footer>
          Einfaches Zeugnis nach § 109 Abs. 1 GewO: Art und Dauer der Tätigkeit. Auf Verlangen ein qualifiziertes Zeugnis mit Leistung und Verhalten ausstellen. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
