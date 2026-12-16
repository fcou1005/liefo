import type { ULists } from '../live/bridge';

const dmy = (d: string | null | undefined) => (d ? d.split('-').reverse().join('.') : '–');
const line = '____________________________';
const eur = (c: number | undefined) => (c != null ? `${(c / 100).toFixed(2).replace('.', ',')} €` : line);

/**
 * The data of each refund case of a month (D-733): U1 for the sick pay, U2 for the protective period and a ban on work.
 * One page per case to check against the electronic claim from the payroll program.
 */
export function UClaimPrint({ l, generatedAt }: { l: ULists; generatedAt: number }) {
  const cases = [
    ...l.u1.map((x) => ({
      kind: 'U1 – Entgeltfortzahlung bei Krankheit',
      who: x,
      from: x.paid_from,
      to: x.paid_to,
      days: x.paid_days,
      cents: x.paid_cents,
      // the health insurance and its rate (D-754)
      kasse: x.kasse ?? null,
      pct: x.refund_pct ?? null,
      refund: x.refund_cents ?? undefined,
      note: 'Betrag mindestens (geplante Stunden × Mindest- oder Garantielohn)',
    })),
    ...l.u2.map((x) => ({
      kind: x.kind === 'ban' ? 'U2 – Mutterschutzlohn (Beschäftigungsverbot)' : x.kind === 'miscarriage' ? 'U2 – Zuschuss zum Mutterschaftsgeld (Schutzfrist nach Fehlgeburt)' : 'U2 – Zuschuss zum Mutterschaftsgeld (Schutzfrist)',
      who: x,
      from: x.from,
      to: x.to,
      days: x.days,
      cents: x.pay_cents,
      kasse: x.kasse ?? null,
      pct: 100 as number | null,
      refund: x.refund_cents,
      note:
        x.kind === 'ban'
          ? x.pay_source === 'real'
            ? 'Betrag aus den drei abgerechneten Monaten vor der Schwangerschaft, wie vom Lohnbüro eingetragen (§ 21 MuSchG)'
            : 'Betrag geschätzt aus den drei Monaten vor der Schwangerschaft (§ 21 MuSchG)'
          : x.net_day_cents != null
            ? // from the net pay entered (D-762)
              `Zuschuss: Netto ${(x.net_day_cents / 100).toFixed(2).replace('.', ',')} € je Kalendertag der drei Monate vor der Schutzfrist abzüglich 13 € (§ 20 MuSchG)`
            : 'Zuschuss vom Lohnbüro (Netto je Kalendertag über 13 €)',
    })),
  ];
  return (
    <div className="statement" data-testid="uclaim-print">
      {cases.map((c, i) => (
        <section key={i} className="st-page" data-testid="uclaim-page">
          <header>
            <div className="st-brand">Liefo · für das Lohnbüro</div>
            <h1>Erstattung {c.kind}</h1>
            <p>Monat {l.month.slice(5, 7)}/{l.month.slice(0, 4)}</p>
          </header>
          <table className="st-days">
            <tbody>
              <tr>
                <td>Name</td>
                <td>{`${c.who.first_name} ${c.who.last_name}`.trim()}</td>
              </tr>
              <tr>
                <td>Personalnummer</td>
                <td>{c.who.personnel_no ?? line}</td>
              </tr>
              <tr>
                <td>Krankenkasse</td>
                <td>{c.kasse ?? line}</td>
              </tr>
              <tr>
                <td>Zeitraum</td>
                <td>
                  {dmy(c.from)}–{dmy(c.to)}
                </td>
              </tr>
              <tr>
                <td>Tage im Monat</td>
                <td>{c.days}</td>
              </tr>
              <tr>
                <td>Betrag</td>
                <td>{eur(c.cents)}</td>
              </tr>
              <tr>
                <td>Erstattungssatz der Kasse</td>
                <td>{c.pct != null ? `${c.pct} %` : '____ %'}</td>
              </tr>
              {c.refund != null && (
                <tr>
                  <td>Erstattung</td>
                  <td data-testid="uclaim-refund">{eur(c.refund)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="small">{c.note}</p>
          <footer>
            Der Antrag geht elektronisch aus dem Lohnprogramm an die Krankenkasse; diese Seite dient zum Abgleich. Erstellt{' '}
            {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })} aus Liefo.
          </footer>
        </section>
      ))}
      {!cases.length && (
        <section className="st-page">
          <p>Keine Erstattungsfälle im Monat {l.month}.</p>
        </section>
      )}
    </div>
  );
}
