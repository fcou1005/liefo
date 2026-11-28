import type { Order } from '@liefo/engine';
import { PROOF_REASON, useProofPhoto } from '../photos';
import { clock } from '../ui/format';

/** Photo proof of an unattended delivery (D-44) for tracking page, restaurant and dispatcher. */
export function ProofPhoto({ order, compact = false }: { order: Order; compact?: boolean }) {
  const { url, error } = useProofPhoto(order);
  const p = order.proof;
  if (!p) return null;
  return (
    <div className={`proof${compact ? ' compact' : ''}`} data-testid="proof">
      <p className="small">
        Zustellnachweis: {PROOF_REASON[p.reason] ?? p.reason} · {clock(p.at)} · {p.distanceM} m von der Adresse
      </p>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt="Foto vom Abstellort" />
        </a>
      ) : (
        <p className="muted small">{error ?? 'Foto wird geladen …'}</p>
      )}
    </div>
  );
}
