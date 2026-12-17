import { useEffect, useState } from 'react';

/**
 * Jump marks for a long panel: one chip per section heading found in the panel, kept up to date as sections
 * appear. The Live tab grew to ten sections; without marks the shift plan sits five screens down.
 */
export function SectionNav({ scope, selector = 'h3, h4', label }: { scope: string; selector?: string; label: string }) {
  const [heads, setHeads] = useState<string[]>([]);
  useEffect(() => {
    const root = document.querySelector(scope);
    if (!root) return;
    const read = () => {
      const next = [...root.querySelectorAll(selector)].map((h) => (h.textContent ?? '').trim()).filter(Boolean);
      setHeads((prev) => (prev.join('|') === next.join('|') ? prev : next));
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [scope, selector]);
  if (heads.length < 3) return null;
  const go = (text: string) => {
    const h = [...(document.querySelector(scope)?.querySelectorAll(selector) ?? [])].find((x) => (x.textContent ?? '').trim() === text);
    h?.scrollIntoView({ block: 'start', behavior: 'auto' });
  };
  return (
    <nav className="section-nav" aria-label={label} data-testid="section-nav">
      {heads.map((t) => (
        <button key={t} type="button" onClick={() => go(t)}>
          {t}
        </button>
      ))}
    </nav>
  );
}
