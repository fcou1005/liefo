import { probationNoticeEnd } from '../ui/shiftplan';

const dmy = (d: string) => d.split('-').reverse().join('.');
const line = '____________________________';

/**
 * A notice in the probation as a template (D-674): the day it reaches him decides the end, two weeks later
 * (§ 622 (3) BGB). Only on paper with a signature by hand (§ 623 BGB); the hint to report to the job agency
 * (§ 2 (2) 3 SGB III). A template, not legal advice.
 */
export function ProbationNoticePrint({ name, received, probation, generatedAt }: { name: string; received: string; probation: string | undefined; generatedAt: number }) {
  const { end, late } = probationNoticeEnd(received, probation);
  return (
    <div className="statement" data-testid="probation-notice-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <p>{line} (Arbeitgeber, Anschrift)</p>
          <p>
            {name}, {line} (Anschrift)
          </p>
          <h1>Kündigung des Arbeitsverhältnisses in der Probezeit</h1>
        </header>
        <p>
          hiermit kündigen wir das mit Ihnen bestehende Arbeitsverhältnis während der Probezeit ordentlich mit einer Frist von zwei Wochen zum {dmy(end)}, hilfsweise zum nächstmöglichen
          Termin.
        </p>
        <p>
          Bitte melden Sie sich spätestens drei Tage nach Erhalt dieses Schreibens bei der Agentur für Arbeit arbeitsuchend; andernfalls kann eine Sperrzeit beim Arbeitslosengeld eintreten
          (§ 38 Abs. 1 SGB III).
        </p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <p>
          Erhalten am {dmy(received)}: {line} (Unterschrift {name})
        </p>
        <footer>
          {late
            ? `Achtung: Zugang am ${dmy(received)} ist nach dem Ende der Probezeit (${dmy(probation as string)}) – dann gilt die längere Frist nach § 622 Abs. 1 BGB. `
            : `Zugang spätestens am letzten Tag der Probezeit${probation ? ` (${dmy(probation)})` : ''}. `}
          Nur schriftlich mit eigenhändiger Unterschrift (§ 623 BGB), nicht per E-Mail oder Messenger. Erstellt{' '}
          {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein Ersatz für eine Rechtsberatung.
        </footer>
      </section>
    </div>
  );
}
