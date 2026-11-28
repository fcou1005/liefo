import { useEffect, useState } from 'react';
import { randomToken, sha256Hex } from '../live/b64';
import { useBridge } from '../live/bridge';

/**
 * Console token for this browser (DECISIONS D-40). The token is created here and stays in this browser's
 * storage; it is never shown. Only its SHA-256 leaves the page, to be registered in `console_tokens` by
 * someone with access to the Supabase project. The VAPID keys need no setup: the Edge Function generates
 * them on first use and keeps them in Supabase Vault.
 */
export function AdminKeysPage() {
  const bridge = useBridge();
  const token = bridge.token;
  const [hash, setHash] = useState<string | null>(null);
  const [label, setLabel] = useState('Laptop');

  useEffect(() => {
    let alive = true;
    if (token) void sha256Hex(token).then((h) => alive && setHash(h));
    else setHash(null);
    return () => {
      alive = false;
    };
  }, [token]);

  const sql = hash ? `insert into public.console_tokens (token_hash, label) values ('${hash}', '${label.replace(/'/g, "''")}');` : '';

  return (
    <div className="home" data-testid="admin-keys">
      <h1>Konsolen-Token</h1>
      <p>
        Der Token entsteht hier im Browser und bleibt in diesem Browser gespeichert. Angezeigt wird er nie. In Supabase landet nur sein SHA-256-Hash,
        eingetragen von jemandem mit Zugang zum Projekt (SQL-Editor oder Claude über den Supabase-Konnektor).
      </p>
      <p className="muted small">Web Push braucht keine Einrichtung: Die Edge Function erzeugt ihre VAPID-Schlüssel selbst und legt sie im Supabase Vault ab.</p>
      {token ? (
        <p data-testid="token-state">In diesem Browser ist ein Konsolen-Token gespeichert.</p>
      ) : (
        <p data-testid="token-state" className="muted">
          In diesem Browser ist noch kein Konsolen-Token gespeichert.
        </p>
      )}
      <button
        className={`btn ${token ? '' : 'btn-primary'}`}
        onClick={() => bridge.setToken(randomToken(32))}
        data-testid="generate"
        title={token ? 'Der alte Token gilt in Supabase weiter, bis sein Hash gelöscht wird' : undefined}
      >
        {token ? 'Neuen Token erzeugen' : 'Token erzeugen und speichern'}
      </button>
      {hash && (
        <>
          <h3>Hash zum Registrieren</h3>
          <div className="secret">
            <code className="name">SHA-256</code>
            <input readOnly value={hash} onFocus={(e) => e.target.select()} aria-label="SHA-256 des Tokens" data-testid="token-hash" />
            <button className="btn small" onClick={() => void navigator.clipboard?.writeText(hash)}>
              kopieren
            </button>
          </div>
          <label className="frow small">
            Bezeichnung <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 40))} />
          </label>
          <pre className="code small" data-testid="token-sql">
            {sql}
          </pre>
          <button className="btn small" onClick={() => void navigator.clipboard?.writeText(sql)}>
            SQL kopieren
          </button>
        </>
      )}
      <p>
        <a href="#/dispatch?live=1">Zur Konsole, Reiter „Live“</a>
      </p>
    </div>
  );
}
