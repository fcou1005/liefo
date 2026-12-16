import { euro } from '../ui/format';
import { tr, type Lang } from '../ui/lang';
import { weekBoard, type BoardOpen, type BoardWish } from '../ui/weekBoard';
import { QrCode } from './Qr';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const LOCALES: Record<Lang, string> = { de: 'de-DE', en: 'en-GB', tr: 'tr-TR', ar: 'ar-u-nu-latn' };
/** "Mo., 14.12." in the reader's language (D-311). */
export const dayHead = (day: string, lang: Lang = 'de') =>
  new Intl.DateTimeFormat(LOCALES[lang], { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${day}T12:00:00Z`));
/** "12–15" for the rain hours of a day (D-273); several stretches with commas. */
export function rainSpan(hours: number[]): string {
  const list = [...new Set(hours)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && (list[j + 1] as number) === (list[j] as number) + 1) j++;
    parts.push(j > i ? `${list[i]}–${(list[j] as number) + 1}` : `${list[i]}`);
    i = j + 1;
  }
  return parts.join(', ');
}
const hours = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} h`;

/** Drivers by days with their confirmed shifts, drivers on duty per day and the open shifts (D-158, D-165). */
export function WeekBoardTable({
  days,
  wishes,
  open,
  rain,
  lang = 'de',
  me,
}: {
  days: string[];
  wishes: BoardWish[];
  open: BoardOpen[];
  rain?: Record<string, number[]>;
  lang?: Lang;
  /** The reader's own row, highlighted (D-334). */
  me?: string | null;
}) {
  const b = weekBoard(days, wishes, open);
  const anyOpen = b.open.some((o) => o.length > 0);
  return (
    <table className="wk-grid">
      <thead>
        <tr>
          <th>{tr('Fahrer', lang)}</th>
          {days.map((d) => (
            <th key={d}>
              {dayHead(d, lang)}
              {/* rain hours (D-273) */}
              {rain?.[d]?.length ? (
                <span className="wk-rain" title={`Regen um ${rain[d]?.map((h) => `${h} Uhr`).join(', ')}`} data-testid="weekplan-rain">
                  {' '}
                  🌧 {rainSpan(rain[d] ?? [])}
                </span>
              ) : null}
            </th>
          ))}
          <th>{tr('Woche', lang)}</th>
        </tr>
      </thead>
      <tbody>
        {b.rows.map((r) => (
          <tr key={r.driverId} className={me && r.driverId === me ? 'wk-me' : undefined} data-testid={me && r.driverId === me ? 'weekplan-me' : 'weekplan-row'}>
            <th>{r.name}</th>
            {r.cells.map((c, i) => (
              // times stay left to right in Arabic (D-311)
              <td key={days[i]}>{c ? <span dir="ltr">{`${hhmm(c.fromMin)}–${hhmm(c.toMin)}`}</span> : ''}</td>
            ))}
            <td>
              <span dir="ltr">{hours(r.minutes)}</span>
            </td>
          </tr>
        ))}
        {b.rows.length === 0 && (
          <tr>
            <td colSpan={days.length + 2}>{tr('Noch keine bestätigten Schichten.', lang)}</td>
          </tr>
        )}
      </tbody>
      <tfoot>
        <tr>
          <th>{tr('Fahrer im Dienst', lang)}</th>
          {b.perDay.map((n, i) => (
            <td key={days[i]}>{n}</td>
          ))}
          <td />
        </tr>
        {anyOpen && (
          <tr data-testid="weekplan-open">
            <th>{tr('Noch offen', lang)}</th>
            {b.open.map((list, i) => (
              <td key={days[i]}>
                {list.map((o) => (
                  <div key={`${o.fromMin}-${o.toMin}`} dir="ltr">
                    {hhmm(o.fromMin)}–{hhmm(o.toMin)}
                    {o.bonusCents ? ` +${euro(o.bonusCents)}` : ''}
                    {o.taken ? ` (${o.taken}?)` : ''}
                  </div>
                ))}
              </td>
            ))}
            <td />
          </tr>
        )}
      </tfoot>
    </table>
  );
}

/** The confirmed shifts of the next seven days as a notice, A4 landscape through the print dialog (D-158). */
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const hm = (m: number) => (m % 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : String(Math.floor(m / 60)));

/** The special days of the week (D-731), e.g. ", 24.12. 11:30–14". */
function specialText(hours: Record<string, [number, number] | null>, days: string[]): string {
  const sp = Object.entries(hours).filter(([k]) => days.includes(k));
  return sp.length ? `, ${sp.map(([k, v]) => `${k.slice(8, 10)}.${k.slice(5, 7)}. ${v ? `${hm(v[0])}–${hm(v[1])}` : 'zu'}`).join(', ')}` : '';
}
/** Opening hours in short (D-675): days with the same hours joined, e.g. "Mo–Fr 11–22, So Ruhetag, Feiertag Ruhetag". */
function openingText(hours: Record<string, [number, number] | null>): string {
  const parts: string[] = [];
  let i = 0;
  while (i < 7) {
    const k = String(i + 1);
    if (!(k in hours)) {
      i++;
      continue;
    }
    const v = JSON.stringify(hours[k]);
    let j = i;
    while (j + 1 < 7 && String(j + 2) in hours && JSON.stringify(hours[String(j + 2)]) === v) j++;
    const days = j > i ? `${WD[i]}–${WD[j]}` : WD[i];
    const h = hours[k];
    parts.push(`${days} ${h ? `${hm(h[0])}–${hm(h[1])}` : 'Ruhetag'}`);
    i = j + 1;
  }
  if ('h' in hours) parts.push(`Feiertag ${hours.h ? `${hm(hours.h[0])}–${hm(hours.h[1])}` : 'Ruhetag'}`);
  return parts.join(', ');
}

export function WeekPlanPrint({
  days,
  wishes,
  open,
  generatedAt,
  rain,
  link,
  rates,
  youth,
  authority,
  opening,
  school,
}: {
  days: string[];
  wishes: BoardWish[];
  open: BoardOpen[];
  generatedAt: number;
  rain?: Record<string, number[]>;
  /** The week link, as a QR code on the notice (D-292). */
  link?: string;
  /** The § 3b rates of the week's holidays, when the dispatcher pays them (D-550). */
  rates?: { day: string; rate: string }[];
  /** Work times and breaks of drivers under 18 (D-630), § 48 JArbSchG. */
  youth?: { name: string; shifts: string[] }[];
  /** The supervisory authority (D-655), § 47 JArbSchG. */
  authority?: string | null;
  /** Opening hours of the restaurants (D-675). */
  opening?: { id: string; name: string; hours: Record<string, [number, number] | null> }[];
  /** Days at the vocational school (D-735), with the end of lessons. */
  school?: { name: string; days: { day: string; end: number | null }[] }[];
}) {
  const inWeek = (school ?? []).map((x) => ({ ...x, days: x.days.filter((d) => days.includes(d.day)) })).filter((x) => x.days.length);
  const anyOpen = open.some((o) => days.includes(o.day));
  return (
    <div className="statement" data-testid="weekplan-print">
      <section className="st-page wk-page">
        <header>
          <div className="st-brand">Liefo · Schichtplan</div>
          <h1>{days.length ? `${dayHead(days[0] as string)} bis ${dayHead(days[days.length - 1] as string)}` : 'Woche'}</h1>
        </header>
        <WeekBoardTable days={days} wishes={wishes} open={open} rain={rain} />
        {rates?.length ? (
          <p data-testid="weekplan-rates">Zuschläge: {rates.map((x) => `${dayHead(x.day)} ${x.rate}`).join(' · ')}</p>
        ) : null}
        {youth?.length ? (
          <p data-testid="weekplan-youth">
            Jugendliche (§ 48 JArbSchG), Arbeitszeit und Pausen: {youth.map((y) => `${y.name}: ${y.shifts.join('; ')}`).join(' · ')}
            {/* the law and the authority (D-655), § 47 */}
            <span data-testid="weekplan-youth-law">
              {' '}
              · Jugendarbeitsschutzgesetz: liegt in der Zentrale aus, online unter gesetze-im-internet.de/jarbschg.{authority ? ` Aufsichtsbehörde: ${authority}.` : ''}
            </span>
          </p>
        ) : null}
        {opening?.length ? (
          // the opening hours of the restaurants (D-675)
          <p data-testid="weekplan-opening">
            Öffnungszeiten: {opening.map((o) => `${o.name} ${openingText(o.hours)}${specialText(o.hours, days)}`).join(' · ')}
          </p>
        ) : null}
        {inWeek.length ? (
          // the days at the vocational school (D-735)
          <p data-testid="weekplan-school">
            Berufsschule: {inWeek.map((x) => `${x.name} ${x.days.map((d) => `${dayHead(d.day)}${d.end != null ? ` bis ${hm(d.end)}` : ''}`).join(', ')}`).join(' · ')}
          </p>
        ) : null}
        <footer>
          Stand {new Date(generatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })}. Gilt, was in der Fahrer-App steht; Tausch und Absage nur über
          die App.
          {anyOpen ? ' Offene Schichten in der App übernehmen.' : ''}
          {rain && Object.values(rain).some((h) => h.length) ? ' 🌧 Regen laut Vorhersage (Open-Meteo), Uhrzeiten von–bis.' : ''}
          {link ? <QrCode text={link} label="Immer aktuell auf dem Handy" size={96} /> : null}
        </footer>
      </section>
    </div>
  );
}
