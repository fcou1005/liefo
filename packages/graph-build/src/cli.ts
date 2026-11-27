#!/usr/bin/env -S npx tsx
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { encodeGraph } from '@liefo/engine';
import { buildGraph, OplReader } from './build';

/**
 * Usage: pnpm --filter @liefo/graph-build build-graph --in highways.opl --out graph-stuttgart.bin.gz [--bbox w,s,e,n] [--max-mb 10]
 * The OPL file comes from: osmium tags-filter … w/highway | osmium cat -f opl,add_metadata=false
 */
const { values } = parseArgs({
  options: {
    in: { type: 'string' },
    out: { type: 'string', default: 'graph-stuttgart.bin.gz' },
    bbox: { type: 'string' },
    'max-mb': { type: 'string', default: '10' },
  },
});
if (!values.in) {
  console.error('missing --in <file.opl>');
  process.exit(2);
}

const t0 = Date.now();
const reader = new OplReader();
const rl = createInterface({ input: createReadStream(values.in), crlfDelay: Infinity });
for await (const line of rl) reader.line(line);
const bbox = values.bbox ? (values.bbox.split(',').map(Number) as [number, number, number, number]) : undefined;
const { graph, stats } = buildGraph(reader, bbox);
const raw = encodeGraph(graph);
const gz = gzipSync(raw, { level: 9 });
writeFileSync(values.out as string, gz);
const mb = statSync(values.out as string).size / 1e6;
console.log(
  JSON.stringify(
    { ...stats, rawMB: +(raw.byteLength / 1e6).toFixed(2), gzipMB: +mb.toFixed(2), seconds: (Date.now() - t0) / 1000 },
    null,
    2,
  ),
);
const max = Number(values['max-mb']);
if (mb > max) {
  console.error(`graph is ${mb.toFixed(2)} MB gzip, above the ${max} MB budget`);
  process.exit(1);
}
