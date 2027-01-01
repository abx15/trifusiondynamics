"use client";

import { useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/auth-store";
import { apiClient } from "@/lib/api-client";
import { useClerk } from "@clerk/nextjs";
import { useCallback } from "react";

export function useLogout() {
  const router = useRouter();
  const clerk = useClerk();
  const clearAuth = useAuthStore((state) => state.clearAuth);

  const logout = useCallback(async () => {
    try {
      // Send logout request without body - rely on cookies being sent via withCredentials
      await apiClient.post("/auth/logout");
    } catch (err) {
      console.warn("Logout API call failed, proceeding with local cleanup:", err);
    }

    // End the Clerk session too (no-op when the user isn't signed in via Clerk)
    try {
      await clerk.signOut();
    } catch (err) {
      console.warn("Clerk sign-out failed:", err);
    }

    clearAuth();

    if (typeof window !== "undefined") {
      router.replace("/login");
    } else {
      router.replace("/login");
    }
  }, [clearAuth, clerk, router]);

  return { logout };
}

export default useLogout;
