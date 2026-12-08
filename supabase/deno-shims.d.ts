// Type shims so `tsc` can check the Deno function locally; Deno itself resolves the npm: specifier.
declare module 'npm:@supabase/supabase-js@2.119.2' {
  export * from '@supabase/supabase-js';
}
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

declare module 'npm:jpeg-js@0.4.4' {
  const jpeg: {
    decode(
      data: Uint8Array,
      opts?: { useTArray?: boolean; maxResolutionInMP?: number; maxMemoryUsageInMB?: number },
    ): { width: number; height: number; data: Uint8Array };
  };
  export default jpeg;
}

// The server console bundle (apps/web/src/server/index.ts), imported by liefo-tick at deploy time (D-105).
declare module 'https://fcou1005.github.io/liefo/server/*' {
  import type { RunOptions, RunReport } from './functions/liefo/ticker.ts';
  export function runServerConsole(o: RunOptions): Promise<RunReport>;
  export function routerFromGraph(bytes: Uint8Array): Promise<unknown>;
}
declare function addEventListener(type: 'beforeunload', listener: () => void): void;
