import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DayReport } from '../ui/dayReport';
import { DayTrend } from './DayTrend';

const report = (day: string, orders: number, avg: number | null): { day: string; data: DayReport } => ({
  day,
  data: {
    day,
    generatedAt: '',
    orders,
    delivered: orders - 2,
    cancelled: 2,
    rejected: 0,
    avgDeliveryMin: avg,
    p90DeliveryMin: avg === null ? null : avg + 15,
    onTimeShare: null,
    revenueCents: 0,
    feeCents: 0,
    tipsCents: 0,
    drivers: 10,
    restaurants: [],
  },
});

describe('day trend (D-91)', () => {
  it('draws one bar per day and the delivery time line in day order, with values on hover', () => {
    const html = renderToStaticMarkup(<DayTrend reports={[report('2026-11-30', 151, 48.2), report('2026-11-28', 942, 147.4), report('2026-11-29', 90, 63.3)]} />);
    expect(html.match(/class="mark"/g)).toHaveLength(3);
    expect(html.match(/class="mark-dot"/g)).toHaveLength(3);
    expect(html).toContain('28.11.: 942 Bestellungen, 940 zugestellt');
    expect(html.indexOf('28.11.: Ø')).toBeLessThan(html.indexOf('30.11.: Ø'));
    expect(html).toContain('Zusage 40 min');
  });

  it('needs at least two days', () => {
    expect(renderToStaticMarkup(<DayTrend reports={[report('2026-11-30', 151, 48.2)]} />)).toBe('');
  });
});
