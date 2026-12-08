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

declare function addEventListener(type: 'beforeunload', listener: () => void): void;
