import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

export function getSupabaseClient() {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "");
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)
    ?? (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined);
  if (!url || !key || !/^https?:\/\//i.test(url)) return null;
  if (!client) {
    client = createClient(url, key, {
      auth: {
        storageKey: "jarvis-supabase-auth",
        flowType: "pkce",
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}
