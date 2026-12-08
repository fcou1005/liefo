// Server console bundle (D-105): engine + console code in one ES module for the Edge Function `liefo-tick`.
// The file name carries the content hash, so a deployed function always imports exactly the code it was
// deployed with; dist/server/runner.json names the current file.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'server');
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (/^runner-[0-9a-f]+\.js$/.test(f)) rmSync(join(out, f));

const result = await build({
  entryPoints: [join(root, 'src', 'server', 'index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  write: false,
  logLevel: 'warning',
});
const code = result.outputFiles[0].contents;
const sha256 = createHash('sha256').update(code).digest('hex');
const file = `runner-${sha256.slice(0, 16)}.js`;
writeFileSync(join(out, file), code);
writeFileSync(join(out, 'runner.json'), `${JSON.stringify({ file, sha256, bytes: code.length, builtAt: new Date().toISOString() }, null, 2)}\n`);
console.log(`server console: dist/server/${file} (${Math.round(code.length / 1024)} KB)`);

// liefo-tick imports this exact file; a different pin means the function has to be deployed again (D-105)
const tick = join(root, '..', '..', 'supabase', 'functions', 'liefo', 'tick.ts');
try {
  const { readFileSync } = await import('node:fs');
  if (!readFileSync(tick, 'utf8').includes(`/server/${file}'`)) {
    const msg = `supabase/functions/liefo/tick.ts pins another runner; set it to ${file} and deploy liefo-tick`;
    console.log(process.env.CI ? `::warning::${msg}` : `note: ${msg}`);
  }
} catch {
  /* no supabase folder next to the app */
}
