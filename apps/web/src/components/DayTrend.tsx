import type { DayReport } from '../ui/dayReport';

/**
 * Course over the archived live days (D-91): orders per day and average delivery time per day, as two
 * small charts with one series each. The table below them is the table view; hover shows the values.
 */
export function DayTrend({ reports }: { reports: { day: string; data: DayReport }[] }) {
  const days = [...reports].sort((a, b) => (a.day < b.day ? -1 : 1));
  if (days.length < 2) return null;
  return (
    <div className="day-trend" data-testid="day-trend">
      <MiniChart title="Bestellungen je Tag" kind="bar" days={days.map((d) => ({ day: d.day, value: d.data.orders, note: `${d.data.delivered} zugestellt` }))} />
      <MiniChart
        title="Ø Lieferzeit je Tag (min)"
        kind="line"
        days={days.map((d) => ({ day: d.day, value: d.data.avgDeliveryMin, note: d.data.p90DeliveryMin !== null ? `P90 ${d.data.p90DeliveryMin} min` : '' }))}
        reference={{ value: 40, label: 'Zusage 40 min' }}
      />
    </div>
  );
}

const W = 300;
const H = 120;
const PAD = { l: 30, r: 8, t: 10, b: 20 };

const short = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const fmt = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');

function MiniChart(props: {
  title: string;
  kind: 'bar' | 'line';
  days: { day: string; value: number | null; note: string }[];
  reference?: { value: number; label: string };
}) {
  const values = props.days.map((d) => d.value).filter((v): v is number => v !== null);
  const max = Math.max(1, ...values, props.reference?.value ?? 0) * 1.1;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const step = iw / props.days.length;
  const x = (i: number) => PAD.l + step * (i + 0.5);
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const points = props.days.map((d, i) => (d.value === null ? null : { x: x(i), y: y(d.value), d }));
  const line = points.filter((p): p is NonNullable<typeof p> => p !== null);
  const barW = Math.max(4, Math.min(24, step - 2));
  return (
    <figure className="mini-chart">
      <figcaption>
        {props.title}
        {props.reference && <span> · gestrichelt: {props.reference.label}</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={props.title}>
        {/* recessive frame: baseline and the top value */}
        <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + ih} y2={PAD.t + ih} className="axis" />
        <text x={PAD.l - 4} y={PAD.t + ih} className="tick" textAnchor="end" dominantBaseline="middle">
          0
        </text>
        <text x={PAD.l - 4} y={y(max / 1.1)} className="tick" textAnchor="end" dominantBaseline="middle">
          {fmt(max / 1.1)}
        </text>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(max / 1.1)} y2={y(max / 1.1)} className="grid" />
        {props.reference && <line x1={PAD.l} x2={W - PAD.r} y1={y(props.reference.value)} y2={y(props.reference.value)} className="ref" />}
        {props.kind === 'bar'
          ? props.days.map((d, i) =>
              d.value === null ? null : (
                <g key={d.day}>
                  <rect x={x(i) - barW / 2} y={y(d.value)} width={barW} height={Math.max(1, PAD.t + ih - y(d.value))} rx={2} className="mark" />
                  {/* hit area larger than the bar */}
                  <rect x={x(i) - step / 2} y={PAD.t} width={step} height={ih} className="hit">
                    <title>{`${short(d.day)}: ${d.value} Bestellungen${d.note ? `, ${d.note}` : ''}`}</title>
                  </rect>
                </g>
              ),
            )
          : (
              <>
                <polyline points={line.map((p) => `${p.x},${p.y}`).join(' ')} className="mark-line" />
                {line.map((p) => (
                  <g key={p.d.day}>
                    <circle cx={p.x} cy={p.y} r={4} className="mark-dot" />
                    <circle cx={p.x} cy={p.y} r={Math.max(8, step / 2)} className="hit">
                      <title>{`${short(p.d.day)}: Ø ${fmt(p.d.value as number)} min${p.d.note ? `, ${p.d.note}` : ''}`}</title>
                    </circle>
                  </g>
                ))}
              </>
            )}
        <text x={x(0)} y={H - 4} className="tick" textAnchor="middle">
          {short(props.days[0]?.day ?? '')}
        </text>
        <text x={x(props.days.length - 1)} y={H - 4} className="tick" textAnchor="middle">
          {short(props.days[props.days.length - 1]?.day ?? '')}
        </text>
      </svg>
    </figure>
  );
}
