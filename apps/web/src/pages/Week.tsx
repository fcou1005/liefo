import { useEffect, useState } from 'react';
import { WeekBoardTable, dayHead } from '../components/WeekPlanPrint';
import { callFn, errorText } from '../live/http';
import type { BoardOpen, BoardWish } from '../ui/weekBoard';
import { currentLang, dirOf, isLang, LANGS, setLang, tr, useLang } from '../ui/lang';
import { shiftsIcs } from '../ui/ics';

interface WeekFeed {
  generated_at: number;
  days: string[];
  wishes: BoardWish[];
  open_shifts: BoardOpen[];
  /** Rain hours per day, today to the day after tomorrow (D-273). */
  rain?: Record<string, number[]>;
}

const ME_KEY = 'liefo-week-me';
function storedMe(): string {
  try {
    const own = localStorage.getItem(ME_KEY);
    if (own) return own;
    // the driver logged in on this phone (live driver app)
    const s = JSON.parse(localStorage.getItem('liefo-live-driver') ?? 'null') as { driverId?: string } | null;
    return s?.driverId ?? '';
  } catch {
    return '';
  }
}

/**
 * The week plan behind the read-only link the dispatcher shares (#/week?t=…, D-165): confirmed shifts of the next
 * seven days with first names, and the open ones. Nothing to sign in, nothing to change here.
 */
export function WeekPage() {
  const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const token = params.get('t') ?? '';
  // in the driver's language (D-311): from the link, else as chosen in the driver app on this phone
  const asked = params.get('lang');
  useEffect(() => {
    if (isLang(asked) && asked !== currentLang()) setLang(asked);
  }, [asked]);
  const lang = useLang();
  const [feed, setFeed] = useState<WeekFeed | null>(null);
  // the own row (D-334): chosen here, else the driver logged in on this phone
  const [me, setMe] = useState<string>(storedMe);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
      setErr('Der Link ist unvollständig.');
      return;
    }
    void callFn<WeekFeed>(`/plan/${token}`).then((r) => {
      if (r.status === 200) setFeed(r.body);
      else setErr(r.status === 404 ? 'Der Link ist ungültig oder gesperrt. Bitte die Disposition nach dem neuen fragen.' : `Nicht geladen: ${errorText(r)}`);
    });
  }, [token]);
  return (
    <div className="week-page" data-testid="week-page" dir={dirOf(lang)}>
      <p className="row-btns">
        <select value={lang} onChange={(e) => (isLang(e.target.value) ? setLang(e.target.value) : undefined)} aria-label={tr('Sprache')} data-testid="week-lang">
          {LANGS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </p>
      <h1>
        {tr('Schichtplan')}
        {feed?.days.length ? ` ${dayHead(feed.days[0] as string, lang)} ${tr('bis')} ${dayHead(feed.days[feed.days.length - 1] as string, lang)}` : ''}
      </h1>
      {!feed && !err && <p className="muted">{tr('Lade …')}</p>}
      {err && <p className="err">{err}</p>}
      {feed && (
        <>
          <p className="row-btns small">
            <label>
              {tr('Ich bin')}{' '}
              <select
                value={me}
                onChange={(e) => {
                  setMe(e.target.value);
                  try {
                    localStorage.setItem(ME_KEY, e.target.value);
                  } catch {
                    /* private mode */
                  }
                }}
                data-testid="week-me"
              >
                <option value="">–</option>
                {[...new Map(feed.wishes.map((w) => [w.driver_id, w.first_name])).entries()]
                  .sort((a, b) => a[1].localeCompare(b[1], 'de'))
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            {/* own shifts into the phone's calendar (D-352) */}
            {me && feed.wishes.some((w) => w.driver_id === me && w.confirmed_from != null && w.confirmed_to != null && !w.cancelled) && (
              <>
                {' '}
                <button
                  className="btn small"
                  onClick={() => {
                    const mine = feed.wishes
                      .filter((w) => w.driver_id === me && w.confirmed_from != null && w.confirmed_to != null && !w.cancelled)
                      .map((w) => ({ day: w.day, from_min: w.confirmed_from as number, to_min: w.confirmed_to as number }));
                    const url = URL.createObjectURL(new Blob([shiftsIcs(mine, me, Date.now(), location.href)], { type: 'text/calendar;charset=utf-8' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'liefo-meine-schichten.ics';
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                  data-testid="week-ics"
                >
                  {tr('In meinen Kalender')}
                </button>
              </>
            )}
          </p>
          <div className="week-scroll">
            <WeekBoardTable days={feed.days} wishes={feed.wishes} open={feed.open_shifts} rain={feed.rain} lang={lang} me={me || null} />
          </div>
          <p className="muted small">
            {tr('Stand')} {new Date(feed.generated_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })}.{' '}
            {tr('Nur zum Ansehen; Wünsche, Tausch, Absage und offene Schichten in der Fahrer-App.')}
            {feed.rain && Object.values(feed.rain).some((h) => h.length) ? ' 🌧 Regen laut Vorhersage, Uhrzeiten von–bis.' : ''}
          </p>
        </>
      )}
    </div>
  );
}
