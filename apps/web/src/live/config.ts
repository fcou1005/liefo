/**
 * Public configuration of the live mode (M7). Both values are public by design: the publishable key only
 * reaches the keep-alive table, RLS denies everything else (DECISIONS D-36). Secrets live in Supabase.
 */
export const SUPABASE_URL = 'https://ypzqwdewnzuebpzjokcz.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ZEgg9fAjC3D0L33dWTeLqQ_TL_ys1wT';
export const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/liefo`;
export const CONSOLE_TOPIC = 'liefo-console';

/** Absolute URL of the web app (Pages sub-path), for links shown to phones. */
export function appUrl(): string {
  return new URL(import.meta.env.BASE_URL, location.origin).toString();
}
