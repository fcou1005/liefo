const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';

/**
 * The invitation to the integration management (D-679), § 167 (2) SGB IX: why, that it is voluntary, what happens with
 * his data, and an answer to tick and send back. A template, not legal advice.
 */
export function BemInvitePrint({ name, days, since, generatedAt }: { name: string; days: number; since: string; generatedAt: number }) {
  return (
    <div className="statement" data-testid="bem-invite-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Vorlage</div>
          <p>{line} (Arbeitgeber, Anschrift)</p>
          <p>
            {name}, {line} (Anschrift)
          </p>
          <h1>Einladung zum Betrieblichen Eingliederungsmanagement (BEM)</h1>
        </header>
        <p>
          Sie waren seit {dmy(since)} an {days} Tagen arbeitsunfähig, also länger als sechs Wochen innerhalb eines Jahres. Nach § 167 Abs. 2 SGB IX bieten wir Ihnen deshalb ein Betriebliches
          Eingliederungsmanagement an.
        </p>
        <p>
          Ziel ist, gemeinsam mit Ihnen zu klären, wie die Arbeitsunfähigkeit überwunden, erneuter Arbeitsunfähigkeit vorgebeugt und Ihr Arbeitsplatz erhalten werden kann – zum Beispiel durch
          andere Schichtzeiten, kürzere Touren oder ein anderes Fahrzeug.
        </p>
        <p>
          Die Teilnahme ist freiwillig. Wenn Sie ablehnen, hat das für Sie keine Nachteile aus dem Arbeitsverhältnis. Sie können jederzeit eine Vertrauensperson Ihrer Wahl mitbringen. Angaben
          zu Ihrer Krankheit machen Sie nur, wenn Sie wollen; sie werden getrennt von der Personalakte aufbewahrt und nur für das BEM verwendet.
        </p>
        <p>Bitte geben Sie uns bis {line} Bescheid.</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift Arbeitgeber {line}
        </p>
        <hr />
        <h2>Antwort</h2>
        <p>☐ Ja, ich möchte am Betrieblichen Eingliederungsmanagement teilnehmen. Ein erstes Gespräch passt mir am {line}.</p>
        <p>☐ Nein, ich möchte derzeit nicht teilnehmen.</p>
        <p>
          Ort, Datum {line} &nbsp; Unterschrift {name} {line}
        </p>
        <footer>
          Schriftlich anbieten und die Antwort aufbewahren: ohne angebotenes BEM wird eine krankheitsbedingte Kündigung schwer. Nach dem Abschluss erneut, wenn wieder mehr als sechs Wochen
          in einem Jahr zusammenkommen. Erstellt {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo. Kein
          Ersatz für eine Rechtsberatung.
        </footer>
      </section>
    </div>
  );
}
