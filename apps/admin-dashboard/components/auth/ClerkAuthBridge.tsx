"use client";

import { useAuth as useClerkAuth } from "@clerk/nextjs";
import { useEffect } from "react";
import { useAuthStore } from "@/lib/auth-store";
import { apiClient } from "@/lib/api-client";

/**
 * Bridges a Clerk session into the app's existing auth-store.
 *
 * - Registers Clerk's getToken() so apiClient can attach fresh session
 *   tokens to backend requests.
 * - On sign-in, loads the user's DB profile from /auth/me (the backend
 *   resolves the Clerk user id to the local user via clerkUserId).
 * - On sign-out, clears the profile only when it was Clerk-sourced
 *   (accessToken is null); legacy cookie sessions are untouched.
 */
export function ClerkAuthBridge() {
  const { isLoaded, isSignedIn, getToken } = useClerkAuth();

  useEffect(() => {
    useAuthStore
      .getState()
      .setClerkGetToken(isSignedIn ? () => getToken() : null);
  }, [isSignedIn, getToken]);

  useEffect(() => {
    if (!isLoaded) return;

    if (isSignedIn) {
      const store = useAuthStore.getState();
      if (store.user) return;

      let cancelled = false;
      (async () => {
        try {
          const res = await apiClient.get("/auth/me");
          if (!cancelled && res.data?.user) {
            useAuthStore.getState().setUser(res.data.user);
          }
        } catch (err) {
          console.error("Failed to load profile for Clerk session:", err);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    const state = useAuthStore.getState();
    if (state.user && !state.accessToken) {
      state.clearAuth();
    }
  }, [isLoaded, isSignedIn]);

  return null;
}

export default ClerkAuthBridge;
