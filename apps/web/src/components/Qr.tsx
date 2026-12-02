import { useEffect, useState } from 'react';

/** One SVG path for the dark modules of a QR code: row runs as horizontal bars. */
export function qrPath(data: boolean[][]): string {
  let d = '';
  data.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      d += `M${start} ${y}h${x - start}v1h-${x - start}z`;
    }
  });
  return d;
}

/**
 * QR code of a link for a phone or tablet (D-103), so nobody types an address. The encoder (uqr, MIT) is
 * loaded only when a code is shown. Drawn as one SVG path, no HTML from a string.
 */
export function QrCode({ text, label, size = 168 }: { text: string; label: string; size?: number }) {
  const [qr, setQr] = useState<{ size: number; path: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void import('uqr').then(({ encode }) => {
      const r = encode(text, { ecc: 'M', border: 2 });
      if (alive) setQr({ size: r.size, path: qrPath(r.data) });
    });
    return () => {
      alive = false;
    };
  }, [text]);
  return (
    <figure className="qr" data-testid="qr">
      {qr ? (
        <svg width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={label} shapeRendering="crispEdges">
          <rect width={qr.size} height={qr.size} fill="#fff" />
          <path d={qr.path} fill="#111" />
        </svg>
      ) : (
        <div style={{ width: size, height: size }} />
      )}
      <figcaption className="muted small">{label}</figcaption>
    </figure>
  );
}

/** A link with a QR code behind a toggle. */
export function QrToggle({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn small" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'QR-Code ausblenden' : 'QR-Code'}
      </button>
      {open && <QrCode text={text} label={label} />}
    </>
  );
}
