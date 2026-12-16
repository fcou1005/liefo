const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * A simple reference (D-708), § 109 (1) GewO: kind and length of the work, no rating of performance or conduct. Who asks
 * for a qualified one gets it written by hand. No reason for the end, no hint at sickness or the works council.
 */
/** Grades of a qualified reference (D-734): the usual phrases for work and conduct. */
export const REFERENCE_GRADES = {
  1: { work: 'stets zu unserer vollsten Zufriedenheit', conduct: 'stets vorbildlich' },
  2: { work: 'stets zu unserer vollen Zufriedenheit', conduct: 'stets einwandfrei' },
  3: { work: 'zu unserer vollen Zufriedenheit', conduct: 'einwandfrei' },
  4: { work: 'zu unserer Zufriedenheit', conduct: 'ohne Beanstandung' },
} as const;

/** Why an interim reference (D-814): the closing sentence and the note in the log. */
export const INTERIM_REASONS = {
  parental: { label: 'vor der Elternzeit', note: 'anlässlich der Elternzeit', close: 'Dieses Zwischenzeugnis erstellen wir auf Wunsch vor der Elternzeit.' },
  boss: { label: 'Wechsel der Vorgesetzten', note: 'wegen eines Vorgesetztenwechsels', close: 'Dieses Zwischenzeugnis erstellen wir wegen eines Wechsels der Vorgesetzten.' },
  own: { label: 'eigener Wunsch', note: 'auf eigenen Wunsch', close: 'Dieses Zwischenzeugnis erstellen wir auf eigenen Wunsch.' },
} as const;
export type InterimReason = keyof typeof INTERIM_REASONS;

/** The sentences on work and conduct of a grade (D-734), to change before printing (D-746). */
export function referenceTexts(name: string, grade: 1 | 2 | 3 | 4, interim = false): { work: string; conduct: string } {
  const g = REFERENCE_GRADES[grade];
  // in the present for an interim reference (D-771)
  return interim
    ? { work: `${name} erledigt die übertragenen Aufgaben ${g.work}. Die Auslieferungen erfolgen zuverlässig und sorgfältig.`, conduct: `Das Verhalten gegenüber Vorgesetzten, Kollegen und Kundschaft ist ${g.conduct}.` }
    : {
        work: `${name} erledigte die übertragenen Aufgaben ${g.work}. Die Auslieferungen erfolgten zuverlässig und sorgfältig.`,
        conduct: `Das Verhalten gegenüber Vorgesetzten, Kollegen und Kundschaft war ${g.conduct}.`,
      };
}

export function ReferencePrint({
  name,
  entry,
  exit,
  vehicle,
  grade,
  texts,
  interim,
  interimReason,
  generatedAt,
}: {
  name: string;
  entry: string | null;
  exit: string | null;
  /** An interim reference while employed (D-771), e.g. before parental leave. */
  interim?: boolean;
  /** Why the interim one (D-814). */
  interimReason?: InterimReason;
  vehicle: string | null;
  /** A qualified reference (D-734): 1 to 4, else the simple one. */
  grade?: 1 | 2 | 3 | 4 | null;
  /** The sentences as changed before printing (D-746). */
  texts?: { work: string; conduct: string } | null;
  generatedAt: number;
}) {
  const g = grade ? (texts ?? referenceTexts(name, grade, interim)) : null;
  return (
    <div className="statement" data-testid="reference-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <h1>{interim ? 'Zwischenzeugnis' : g ? 'Qualifiziertes Arbeitszeugnis' : 'Arbeitszeugnis'}</h1>
          <p>Arbeitgeber (Briefkopf) {line}</p>
        </header>
        <p>
          {interim
            ? `${name}, geboren am ${line}, ist ${entry ? `seit dem ${dmy(entry)}` : `seit ${line}`} in unserem Betrieb als Auslieferungsfahrer/in beschäftigt.`
            : `${name}, geboren am ${line}, war ${entry ? `vom ${dmy(entry)}` : `seit ${line}`} bis zum ${dmy(exit ?? '')} in unserem Betrieb als Auslieferungsfahrer/in beschäftigt.`}
        </p>
        <p>Zu den Aufgaben {interim ? 'gehören' : 'gehörten'}:</p>
        <ul>
          <li>Abholung der Bestellungen in den Partnerrestaurants und Zustellung an die Kundschaft{vehicle ? ` mit ${vehicle}` : ''}</li>
          <li>Übergabe der Bestellungen, auch mit Barzahlung und Abrechnung des Bargelds</li>
          <li>Einhaltung der Hygiene- und Sicherheitsvorgaben bei Transport und Übergabe</li>
          <li>Abstimmung mit der Disposition über die Fahrer-App</li>
        </ul>
        {g && (
          // work and conduct in the usual phrases (D-734)
          <>
            <p data-testid="reference-work">{g.work}</p>
            <p data-testid="reference-conduct">{g.conduct}</p>
            <p data-testid="reference-close">
              {interim
                ? `${INTERIM_REASONS[interimReason ?? 'parental'].close} Wir freuen uns auf die weitere Zusammenarbeit.`
                : 'Wir bedanken uns für die Zusammenarbeit und wünschen für die Zukunft alles Gute.'}
            </p>
          </>
        )}
        <p>
          Ort, Datum {line} &nbsp; Unterschrift {line}
        </p>
        <footer>
          {g ? 'Qualifiziertes Zeugnis nach § 109 Abs. 1 GewO: Art, Dauer, Leistung und Verhalten – vor der Übergabe lesen und anpassen.' : 'Einfaches Zeugnis nach § 109 Abs. 1 GewO: Art und Dauer der Tätigkeit. Auf Verlangen ein qualifiziertes Zeugnis mit Leistung und Verhalten ausstellen.'} Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
        </footer>
      </section>
    </div>
  );
}
