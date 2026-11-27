// Downloads the latest street graph release into apps/web/public/data for `pnpm dev`.
import { mkdirSync, writeFileSync } from 'node:fs';

const url = 'https://github.com/fcou1005/liefo/releases/download/graph-latest/graph-stuttgart.bin.gz';
const out = new URL('../apps/web/public/data/graph-stuttgart.bin.gz', import.meta.url);
const res = await fetch(url);
if (!res.ok) {
  console.error(`download failed: HTTP ${res.status} (${url})`);
  process.exit(1);
}
const buf = Buffer.from(await res.arrayBuffer());
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, buf);
console.log(`saved ${(buf.length / 1e6).toFixed(2)} MB to ${out.pathname}`);
