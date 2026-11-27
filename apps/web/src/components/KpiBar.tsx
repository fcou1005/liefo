import { useMeta } from '../state/mirror';
import { num, pct } from '../ui/format';

export function KpiBar() {
  const meta = useMeta();
  const k = meta?.kpis;
  if (!k) return <div className="kpis" />;
  const items: [string, string, string?][] = [
    ['Bestellungen', `${k.ordersDelivered} / ${k.ordersCreated}`, 'zugestellt / eingegangen'],
    ['Offen', String(k.ordersOpen)],
    ['Ø Lieferzeit', `${num(k.avgDeliveryMin)} min`],
    ['P90', `${num(k.p90DeliveryMin)} min`],
    ['Pünktlich', pct(k.onTimeShare)],
    ['Ø Essen wartet', `${num(k.avgFoodWaitMin)} min`],
    ['Ø Fahrer wartet', `${num(k.avgDriverWaitMin)} min`],
    ['Bündelquote', pct(k.bundleShare)],
    ['Aufträge/Fahrer-h', num(k.ordersPerDriverHour, 2)],
    ['km/Auftrag', num(k.kmPerOrder)],
    ['Leer-km', pct(k.emptyKmShare)],
    ['Annahmequote', pct(k.offerAcceptRate)],
    ['ETA-Fehler', `${num(k.etaAbsErrorMin)} min`, 'Ø Abweichung von der ersten Zusage'],
  ];
  return (
    <div className="kpis" data-testid="kpis">
      {items.map(([label, value, title]) => (
        <div className="kpi" key={label} title={title}>
          <div className="kpi-value">{value}</div>
          <div className="kpi-label">{label}</div>
        </div>
      ))}
    </div>
  );
}
