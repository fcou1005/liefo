import { decodeGraph, GraphRouter, isGzip } from '@liefo/engine';

/**
 * Entry of the server console bundle (D-105): built into dist/server/runner-<hash>.js and imported by the Edge
 * Function `liefo-tick` at deploy time. The engine package is bundled in unchanged.
 */
export { runServerConsole, PULL_MS, type ConsoleApi, type RunReport, type ServerConsoleDeps } from './console';

/** Street graph from the file the Pages site serves (gzip or raw). */
export async function routerFromGraph(bytes: Uint8Array): Promise<GraphRouter> {
  let raw = bytes;
  if (isGzip(raw)) {
    const stream = new Blob([raw as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new GraphRouter(decodeGraph(raw));
}
