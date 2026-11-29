/** Last resort when neither the WebGL map nor the raster map can be shown. */
export function MapUnavailable({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'map-off compact' : 'map map-off'} data-testid="map-off">
      <strong>Karte nicht verfügbar</strong>
      {!compact && <span>Die Kartenbibliothek oder die Kartenkacheln ließen sich nicht laden. Alles andere funktioniert auch ohne Karte.</span>}
    </div>
  );
}
