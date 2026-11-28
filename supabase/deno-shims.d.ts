// Type shims so `tsc` can check the Deno function locally; Deno itself resolves the npm: specifier.
declare module 'npm:@supabase/supabase-js@2.119.2' {
  export * from '@supabase/supabase-js';
}
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};
