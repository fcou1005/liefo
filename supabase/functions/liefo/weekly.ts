/**
 * Weekly report for the alarm phones (D-108): the seven days before today against the seven before those,
 * from the stored day reports (D-72). Day reports hold aggregates only, so this does too.
 */

interface DayFigures {
  orders?: number;
  delivered?: number;
  cancelled?: number;
  avgDeliveryMin?: number | null;
  onTimeShare?: number | null;
  revenueCents?: number;
  availability?: { browser?: number; server?: number; ready?: number; down?: number };
  /** Per driver: cash taken and, since D-127, handed over that day. */
  driverRows?: { name?: string; cashCents?: number; handedCents?: number }[];
}

export interface WeekFigures {
  days: number;
  orders: number;
  delivered: number;
  cancelled: number;
  /** Weighted by delivered orders. */
  avgDeliveryMin: number | null;
  onTimeShare: number | null;
  revenueCents: number;
  best: { day: string; orders: number } | null;
  /** Minutes the server console ran and minutes nobody could answer, 11:00–23:30 (D-111). */
  serverMin: number;
  downMin: number;
  /** Cash a driver took and did not hand over by the end of the day (D-127), summed per name. */
  cashOpen: { name: string; cents: number }[];
}

export interface WeekSummary {
  /** ISO week of the reported week, e.g. 2026-W49. */
  week: string;
  from: string;
  to: string;
  current: WeekFigures;
  previous: WeekFigures;
}

const DAY_MS = 86_400_000;

function dayMs(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function dayStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** ISO 8601 week of a calendar day (the week of its Thursday). */
export function isoWeek(day: string): string {
  const t = dayMs(day);
  const weekday = (new Date(t).getUTCDay() + 6) % 7;
  const thursday = t + (3 - weekday) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function figures(reports: { day: string; data: unknown }[]): WeekFigures {
  let orders = 0;
  let delivered = 0;
  let cancelled = 0;
  let revenueCents = 0;
  let minSum = 0;
  let minWeight = 0;
  let onTimeSum = 0;
  let onTimeWeight = 0;
  let best: WeekFigures['best'] = null;
  let serverMin = 0;
  let downMin = 0;
  const cash = new Map<string, number>();
  for (const r of reports) {
    const f = (r.data ?? {}) as DayFigures;
    for (const d of f.driverRows ?? []) {
      // only days that recorded handovers: before D-127 the reports know the cash taken, not what came back
      if (typeof d.cashCents !== 'number' || typeof d.handedCents !== 'number' || !d.name) continue;
      const open = d.cashCents - d.handedCents;
      if (open > 0) cash.set(d.name, (cash.get(d.name) ?? 0) + open);
    }
    serverMin += f.availability?.server ?? 0;
    downMin += f.availability?.down ?? 0;
    const o = f.orders ?? 0;
    const d = f.delivered ?? 0;
    orders += o;
    delivered += d;
    cancelled += f.cancelled ?? 0;
    revenueCents += f.revenueCents ?? 0;
    if (typeof f.avgDeliveryMin === 'number' && d > 0) {
      minSum += f.avgDeliveryMin * d;
      minWeight += d;
    }
    if (typeof f.onTimeShare === 'number' && d > 0) {
      onTimeSum += f.onTimeShare * d;
      onTimeWeight += d;
    }
    if (o > 0 && (!best || o > best.orders)) best = { day: r.day, orders: o };
  }
  return {
    days: reports.length,
    orders,
    delivered,
    cancelled,
    avgDeliveryMin: minWeight ? Math.round((minSum / minWeight) * 10) / 10 : null,
    onTimeShare: onTimeWeight ? Math.round((onTimeSum / onTimeWeight) * 1000) / 1000 : null,
    revenueCents,
    best,
    serverMin,
    downMin,
    cashOpen: [...cash.entries()].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
  };
}

const eur = (cents: number) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

/** "Lea 12,50 €, Can 4,00 € (zusammen 16,50 €)." for the cash still out (D-127). */
export function cashOpenText(list: { name: string; cents: number }[]): string {
  const sorted = [...list].sort((a, b) => b.cents - a.cents);
  const total = sorted.reduce((a, x) => a + x.cents, 0);
  return `${sorted.map((x) => `${x.name} ${eur(x.cents)}`).join(', ')}${sorted.length > 1 ? ` (zusammen ${eur(total)})` : ''}.`;
}

/** `today` is the Berlin calendar day of the run (a Monday): the week is the seven days before it. */
export function weekSummary(reports: { day: string; data: unknown }[], today: string): WeekSummary {
  const t = dayMs(today);
  const from = dayStr(t - 7 * DAY_MS);
  const to = dayStr(t - DAY_MS);
  const prevFrom = dayStr(t - 14 * DAY_MS);
  const inRange = (a: string, b: string) => reports.filter((r) => r.day >= a && r.day <= b);
  return {
    week: isoWeek(from),
    from,
    to,
    current: figures(inRange(from, to)),
    previous: figures(inRange(prevFrom, dayStr(t - 8 * DAY_MS))),
  };
}

const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function duration(min: number): string {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function signed(n: number, unit = ''): string {
  const r = Math.round(n * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${String(Math.abs(r)).replace('.', ',')}${unit}`;
}

/** Push text: one line per figure that exists, with the change against the week before. */
export function weekText(s: WeekSummary): { title: string; body: string } {
  const title = `Liefo: Woche ${s.week.slice(-2)}`;
  const c = s.current;
  const p = s.previous;
  if (c.orders === 0) return { title, body: `Keine Live-Bestellungen vom ${s.from.slice(8)}.${s.from.slice(5, 7)}. bis ${s.to.slice(8)}.${s.to.slice(5, 7)}.` };
  const parts = [`${c.orders} Bestellungen${p.orders ? ` (${signed(((c.orders - p.orders) / p.orders) * 100, ' %')})` : ''}, ${c.delivered} zugestellt`];
  if (c.avgDeliveryMin !== null) {
    parts.push(`Ø ${String(c.avgDeliveryMin).replace('.', ',')} min${p.avgDeliveryMin !== null ? ` (${signed(c.avgDeliveryMin - p.avgDeliveryMin)})` : ''}`);
  }
  if (c.onTimeShare !== null) {
    const pct = Math.round(c.onTimeShare * 100);
    parts.push(`pünktlich ${pct} %${p.onTimeShare !== null ? ` (${signed(pct - Math.round(p.onTimeShare * 100), ' Pkt.')})` : ''}`);
  }
  if (c.best) parts.push(`stärkster Tag ${WEEKDAY[new Date(dayMs(c.best.day)).getUTCDay()]} mit ${c.best.orders}`);
  if (c.serverMin > 0) parts.push(`Server-Notbetrieb ${duration(c.serverMin)}`);
  if (c.downMin > 0) parts.push(`Ausfall ${duration(c.downMin)}`);
  const body = `${parts.join(', ')}.`;
  return { title, body: c.cashOpen.length ? `${body} Bargeld nicht abgegeben: ${cashOpenText(c.cashOpen)}` : body };
}
