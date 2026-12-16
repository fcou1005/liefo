const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/** Where the request goes in Baden-Württemberg (D-798): with the mother's protection the Regierungspräsidium for both, else the KVJS. */
export function dismissalOffice(laws: ('MuSchG' | 'BEEG')[]): { office: string; fee: string; ticks: string } {
  if (laws.includes('MuSchG'))
    return {
      office: 'Regierungspräsidium (regional zuständig, Referat Mutterschutz)',
      fee: '200 bis 2.000 €',
      ticks: laws.includes('BEEG') ? '§ 17 Abs. 2 MuSchG und § 18 Abs. 1 BEEG' : '§ 17 Abs. 2 MuSchG',
    };
  return { office: 'Kommunalverband für Jugend und Soziales Baden-Württemberg (KVJS), Dezernat Elternzeit', fee: '200 bis 1.000 €', ticks: '§ 18 Abs. 1 BEEG' };
}

/**
 * The request to declare a dismissal admissible (D-798), before the notice: the office in Baden-Württemberg, both laws
 * when both protect (D-797), the reason not tied to the pregnancy or the birth. A template, not legal advice.
 */
export function DismissalRequestPrint({ name, laws, why, exitDay, generatedAt }: { name: string; laws: ('MuSchG' | 'BEEG')[]; why: string[]; exitDay: string | null; generatedAt: number }) {
  const o = dismissalOffice(laws);
  return (
    <div className="statement" data-testid="dismissal-request-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <p>{line} (Arbeitgeber, Anschrift, Ansprechperson, Telefon)</p>
          <p data-testid="dismissal-request-office">An: {o.office}</p>
          <h1>Antrag auf Zulässigkeitserklärung einer Kündigung</h1>
        </header>
        <p data-testid="dismissal-request-law">nach {o.ticks}</p>
        <p>
          Beschäftigte Person: {name}, geboren am {line}, Anschrift {line}, beschäftigt seit {line} als Auslieferungsfahrer/in, {line} Stunden die Woche.
        </p>
        <p>Besonderer Kündigungsschutz: {why.join(', ') || line}.</p>
        <p>
          Beabsichtigt ist eine {line} (ordentliche / außerordentliche) Kündigung{exitDay ? ` zum ${dmy(exitDay)}` : ''}. Gründe, die nicht mit der Schwangerschaft, der Entbindung oder der
          Elternzeit zusammenhängen (z. B. Betriebsschließung, Existenzgefährdung, schwere Pflichtverletzung), mit Nachweisen:
        </p>
        <p>{line}</p>
        <p>{line}</p>
        <p>Betriebsrat: {line} (vorhanden / nicht vorhanden) &nbsp; Schwerbehinderung: {line}</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <footer>
          Vor der Kündigung stellen; gekündigt wird erst nach der Zulässigkeitserklärung, schriftlich und mit Angabe des Grundes (§ 17 Abs. 2 MuSchG). Die Bearbeitung ist gebührenpflichtig ({o.fee}{' '}
          nach Aufwand). Alle Unterlagen gehen auch an die beschäftigte Person. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein Ersatz für eine Rechtsberatung.
        </footer>
      </section>
    </div>
  );
}
