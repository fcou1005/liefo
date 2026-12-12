import { useEffect, useState } from 'react';
import { WeekBoardTable, dayHead } from '../components/WeekPlanPrint';
import { callFn, errorText } from '../live/http';
import type { BoardOpen, BoardWish } from '../ui/weekBoard';

interface WeekFeed {
  generated_at: number;
  days: string[];
  wishes: BoardWish[];
  open_shifts: BoardOpen[];
  /** Rain hours per day, today to the day after tomorrow (D-273). */
  rain?: Record<string, number[]>;
}

/**
 * The week plan behind the read-only link the dispatcher shares (#/week?t=…, D-165): confirmed shifts of the next
 * seven days with first names, and the open ones. Nothing to sign in, nothing to change here.
 */
export function WeekPage() {
  const token = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('t') ?? '';
  const [feed, setFeed] = useState<WeekFeed | null>(null);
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
    <div className="week-page" data-testid="week-page">
      <h1>Schichtplan{feed?.days.length ? ` ${dayHead(feed.days[0] as string)} bis ${dayHead(feed.days[feed.days.length - 1] as string)}` : ''}</h1>
      {!feed && !err && <p className="muted">Lade …</p>}
      {err && <p className="err">{err}</p>}
      {feed && (
        <>
          <div className="week-scroll">
            <WeekBoardTable days={feed.days} wishes={feed.wishes} open={feed.open_shifts} rain={feed.rain} />
          </div>
          <p className="muted small">
            Stand {new Date(feed.generated_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })}. Nur zum Ansehen; Wünsche, Tausch, Absage und offene
            Schichten in der Fahrer-App.{feed.rain && Object.values(feed.rain).some((h) => h.length) ? ' 🌧 Regen laut Vorhersage, Uhrzeiten von–bis.' : ''}
          </p>
        </>
      )}
    </div>
  );
}
