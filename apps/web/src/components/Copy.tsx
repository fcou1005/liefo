import { useState } from 'react';

/** Copies text to the clipboard and says so for a moment. */
export function Copy({ text, label = 'kopieren' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn small"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
    >
      {done ? 'kopiert' : label}
    </button>
  );
}
