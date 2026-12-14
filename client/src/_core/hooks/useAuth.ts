import { trpc } from "@/lib/trpc";
import { getSupabaseClient } from "@/lib/supabase";
import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useState } from "react";

type UseAuthOptions = { redirectOnUnauthenticated?: boolean; redirectPath?: string };
const TOKEN_KEY = "jarvis-supabase-access-token";
const LEGACY_REFRESH_TOKEN_KEY = "jarvis-supabase-refresh-token";

function saveBackendToken(session: Session | null) {
  try {
    if (session?.access_token) localStorage.setItem(TOKEN_KEY, session.access_token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // The Supabase SDK reports persistence failures during sign-in; do not break render.
  }
}

function getAuthError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "Authentication failed. Check your details and try again.";
}

export function useAuth(_options?: UseAuthOptions) {
  const utils = trpc.useUtils();
  const supabase = getSupabaseClient();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const meQuery = trpc.auth.me.useQuery(undefined, {
    enabled: sessionReady && Boolean(session),
    retry: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    let active = true;
    if (!supabase) {
      setSessionReady(true);
      saveBackendToken(null);
      return;
    }

    const initialize = async () => {
      try {
        let { data, error } = await supabase.auth.getSession();
        if (error) throw error;

        // Migrate sessions created by the previous custom token/refresh-token flow.
        if (!data.session) {
          let accessToken = "";
          let refreshToken = "";
          try {
            accessToken = localStorage.getItem(TOKEN_KEY) ?? "";
            refreshToken = localStorage.getItem(LEGACY_REFRESH_TOKEN_KEY) ?? "";
          } catch { /* Storage can be unavailable in embedded/private contexts. */ }
          if (accessToken && refreshToken) {
            const migrated = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
            if (!migrated.error) data = { session: migrated.data.session };
          }
        }

        if (!active) return;
        setSession(data.session);
        saveBackendToken(data.session);
        setSessionReady(true);
        if (data.session) {
          await utils.auth.me.invalidate();
          await utils.auth.me.refetch();
        } else {
          try { localStorage.removeItem(LEGACY_REFRESH_TOKEN_KEY); } catch { /* Ignore unavailable storage. */ }
        }
      } catch {
        if (!active) return;
        setSession(null);
        saveBackendToken(null);
        setSessionReady(true);
      }
    };

    void initialize();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      saveBackendToken(nextSession);
      setSessionReady(true);
      if (nextSession) {
        window.setTimeout(() => {
          void utils.auth.me.invalidate();
        }, 0);
      } else {
        void utils.auth.me.reset();
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [supabase, utils]);

  const verifyApplicationSession = useCallback(async (nextSession: Session) => {
    saveBackendToken(nextSession);
    const result = await meQuery.refetch();
    if (result.error || !result.data) {
      throw new Error(result.error
        ? `Supabase signed you in, but J.A.R.V.I.S could not verify the session: ${result.error.message}`
        : "Supabase signed you in, but J.A.R.V.I.S could not load your account. Check the Supabase server configuration and database connection.");
    }
  }, [meQuery.refetch]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error("Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the Vercel project.");
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(getAuthError(error));
    if (!data.session) throw new Error("Supabase did not return an authenticated session. Check whether email confirmation is required.");
    setSession(data.session);
    saveBackendToken(data.session);
    await verifyApplicationSession(data.session);
    return "Signed in successfully.";
  }, [supabase, verifyApplicationSession]);

  const signUp = useCallback(async (email: string, password: string, displayName?: string) => {
    if (!supabase) throw new Error("Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the Vercel project.");
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: displayName?.trim() ? { full_name: displayName.trim(), name: displayName.trim() } : undefined,
      },
    });
    if (error) throw new Error(getAuthError(error));
    if (!data.session) return "Account created. Check your email to confirm it, then return here to sign in.";
    setSession(data.session);
    saveBackendToken(data.session);
    await verifyApplicationSession(data.session);
    return "Account created and signed in successfully.";
  }, [supabase, verifyApplicationSession]);

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) throw new Error("Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the Vercel project.");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
    if (error) {
      const message = getAuthError(error);
      if (/provider.*(not enabled|disabled)|unsupported provider/i.test(message)) {
        throw new Error("Google sign-in is not enabled for this J.A.R.V.I.S workspace yet. Enable Google in Supabase → Authentication → Providers, then add this app URL to Supabase → Authentication → URL Configuration.");
      }
      throw new Error(message);
    }
  }, [supabase]);

  const logout = useCallback(async () => {
    if (supabase) await supabase.auth.signOut({ scope: "local" });
    saveBackendToken(null);
    try { localStorage.removeItem(LEGACY_REFRESH_TOKEN_KEY); } catch { /* Ignore unavailable storage. */ }
    setSession(null);
    await utils.auth.me.reset();
  }, [supabase, utils]);

  const state = useMemo(() => ({
    user: meQuery.data ?? null,
    loading: !sessionReady || (Boolean(session) && meQuery.isLoading),
    error: meQuery.error ?? null,
    isAuthenticated: Boolean(meQuery.data),
    configured: Boolean(supabase),
  }), [meQuery.data, meQuery.error, meQuery.isLoading, session, sessionReady, supabase]);

  return { ...state, refresh: () => meQuery.refetch(), logout, signIn, signUp, signInWithGoogle };
}
