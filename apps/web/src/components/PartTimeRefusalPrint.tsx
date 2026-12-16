const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * Part-time in parental leave refused (D-802): only in writing with the urgent operational reasons, within 4 weeks
 * (8 weeks from the third birthday) after the request (§ 15 Abs. 7 Satz 4 BEEG); without it the consent counts as given.
 * Without a claim (D-803) the gaps are named; then it is a refusal of an agreement (§ 15 Abs. 5 BEEG). A template.
 */
export function PartTimeRefusalPrint({ name, asked, due, gaps, generatedAt }: { name: string; asked: string; due: string | null; gaps: string[]; generatedAt: number }) {
  return (
    <div className="statement" data-testid="parttime-refusal-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <p>{line} (Arbeitgeber, Anschrift)</p>
          <p>
            {name}, {line} (Anschrift)
          </p>
          <h1>Ablehnung der Teilzeit während der Elternzeit</h1>
        </header>
        <p>
          Ihren Antrag vom {dmy(asked)} auf Verringerung der Arbeitszeit während der Elternzeit auf {line} Stunden die Woche ab {line} lehnen wir ab.
        </p>
        {gaps.length > 0 ? (
          <p data-testid="parttime-refusal-gaps">Ein Anspruch nach § 15 Abs. 7 BEEG besteht nicht: {gaps.join('; ')}. Über eine Vereinbarung nach § 15 Abs. 5 BEEG sprechen wir gern mit Ihnen.</p>
        ) : (
          <>
            <p>Dem Anspruch stehen dringende betriebliche Gründe entgegen (§ 15 Abs. 7 Satz 1 Nr. 4 BEEG):</p>
            <p>{line}</p>
            <p>{line}</p>
          </>
        )}
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <p>
          Erhalten am {line}: {line} (Unterschrift {name})
        </p>
        <footer data-testid="parttime-refusal-due">
          Muss {due ? `bis ${dmy(due)} ` : ''}zugehen (4 Wochen nach dem Antrag, ab dem 3. Geburtstag 8 Wochen), schriftlich mit Gründen; sonst gilt die Zustimmung als erteilt (§ 15 Abs. 7 Satz 5
          BEEG). Den Tag der Ablehnung in Liefo eintragen. Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein
          Ersatz für eine Rechtsberatung.
        </footer>
      </section>
    </div>
  );
}
