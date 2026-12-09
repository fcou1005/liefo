import { defineConfig } from 'vitest/config';

// db.ts imports supabase-js the Deno way; in tests the same version from node_modules
export default defineConfig({
  resolve: { alias: [{ find: /^npm:@supabase\/supabase-js@[\d.]+$/, replacement: '@supabase/supabase-js' }] },
});
