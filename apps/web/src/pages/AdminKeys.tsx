import { useState } from 'react';
import { b64url, randomToken } from '../live/b64';
import { liveBridge } from '../live/bridge';

interface Generated {
  dispatchToken: string;
  vapidPublic: string;
  vapidPrivate: string;
}

/** VAPID key pair (P-256) and dispatch token, generated in this browser with WebCrypto. */
async function generate(): Promise<Generated> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { dispatchToken: randomToken(32), vapidPublic: b64url(pub), vapidPrivate: jwk.d as string };
}

function Secret({ name, value }: { name: string; value: string }) {
  return (
    <div className="secret">
      <code className="name">{name}</code>
      <input readOnly value={value} onFocus={(e) => e.target.select()} aria-label={name} data-testid={`secret-${name}`} />
      <button className="btn small" onClick={() => void navigator.clipboard?.writeText(value)}>
        kopieren
      </button>
    </div>
  );
}

/**
 * Setup page for the live secrets. Nothing here leaves the browser: the values go into the Supabase dashboard
 * (Edge Function secrets), never into the repository or a chat (DECISIONS D-36).
 */
export function AdminKeysPage() {
  const [g, setG] = useState<Generated | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <div className="home" data-testid="admin-keys">
      <h1>Live-Secrets erzeugen</h1>
      <p>
        Die Werte entstehen hier im Browser (WebCrypto) und werden nirgends hin gesendet. Trage sie in Supabase unter{' '}
        <b>Edge Functions → Secrets</b> ein. Der private VAPID-Schlüssel gehört nur dorthin.
      </p>
      <button className="btn btn-primary" onClick={() => void generate().then((x) => { setG(x); setSaved(false); })} data-testid="generate">
        Werte erzeugen
      </button>
      {g && (
        <>
          <Secret name="DISPATCH_TOKEN" value={g.dispatchToken} />
          <Secret name="VAPID_PUBLIC_KEY" value={g.vapidPublic} />
          <Secret name="VAPID_PRIVATE_KEY" value={g.vapidPrivate} />
          <p className="muted small">
            Neue VAPID-Schlüssel machen bestehende Push-Abos ungültig; die Fahrer aktivieren Benachrichtigungen dann einmal neu.
          </p>
          <button
            className="btn"
            onClick={() => {
              liveBridge.setToken(g.dispatchToken);
              setSaved(true);
            }}
          >
            Dispatch-Token in diesem Browser speichern
          </button>
          {saved && <p className="small">Gespeichert. Danach in der Konsole im Reiter „Live“ starten.</p>}
        </>
      )}
      <p>
        <a href="#/dispatch">Zur Konsole</a>
      </p>
    </div>
  );
}
