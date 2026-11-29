/** Shown instead of a map when the browser has no WebGL. */
export function MapUnavailable({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'map-off compact' : 'map map-off'} data-testid="map-off">
      <strong>Karte nicht verfügbar</strong>
      {!compact && (
        <span>
          Dieser Browser hat WebGL aus, meist weil die Grafikbeschleunigung abgeschaltet ist. In Chrome oder Edge unter Einstellungen → System
          „Grafikbeschleunigung verwenden“ einschalten und den Browser neu starten. Alles andere funktioniert auch ohne Karte.
        </span>
      )}
    </div>
  );
}
