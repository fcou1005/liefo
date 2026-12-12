import { describe, expect, it } from 'vitest';
import { availabilityText, commitLine, commitsDiffer, webhookTestText } from './LiveAccess';

describe('console texts', () => {
  it('says what the webhook test found (D-112)', () => {
    expect(webhookTestText({ status: 200, ms: 84, url: 'https://x/functions/v1/liefo/sink/rst_a', ownSink: true })).toEqual({
      text: 'Test-Ereignis „ping“ an Liefo-Testempfänger: 200 in 84 ms. Signatur gültig.',
      ok: true,
    });
    expect(webhookTestText({ status: 401, ms: 120, url: 'https://pos.example.test/hook', ownSink: false }).text).toBe(
      'pos.example.test: 401, vermutlich passt das Webhook-Secret nicht (Signatur abgelehnt).',
    );
    expect(webhookTestText({ status: 0, ms: 5000, url: 'https://pos.example.test/hook', ownSink: false }).ok).toBe(false);
    expect(webhookTestText({ error: 'Restaurant unbekannt' })).toEqual({ text: 'Nicht gesendet: Restaurant unbekannt', ok: false });
  });

  it('writes the availability of a day as one line (D-111)', () => {
    expect(availabilityText({ browser: 552, server: 14, down: 3 })).toBe('Browser 9 h 12 min · Server 14 min · bereit 0 min · Ausfall 3 min');
  });
});

describe('function and page commit (D-312)', () => {
  it('says whether the function runs the page\'s commit', () => {
    const a = '807025a774d8874a626cf9f2d424b7f5c010faaa';
    const b = '9f00c0ffee0000000000000000000000000000aa';
    expect(commitsDiffer(a, a)).toBe(false);
    expect(commitsDiffer(a, b)).toBe(true);
    expect(commitsDiffer(null, b)).toBe(false);
    expect(commitsDiffer(a, 'dev')).toBe(false);
    expect(commitLine(a, a)).toBe('Function und Seite auf demselben Stand (807025a).');
    expect(commitLine(a, b)).toContain('Function läuft auf 807025a, die Seite auf 9f00c0f: Function veraltet');
    expect(commitLine(null, b)).toContain('Commit unbekannt');
  });
});
