import { create } from "zustand";
import Cookies from "js-cookie";

export interface User {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  mustChangePassword?: boolean;
  organizationId: string;
  organization?: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
  } | null;
  roles: string[];
  permissions: string[];
  createdAt: string;
  updatedAt: string;
  linkedClientId?: string | null;
}

export type PrimaryRole =
  | "super_admin"
  | "admin"
  | "analyst_marketing"
  | "support_agent"
  | "client";

export function getPrimaryRole(roles: string[] = []): PrimaryRole {
  const normalized = roles.map((r) => r.toLowerCase().trim());

  if (normalized.includes("super_admin") || normalized.includes("superadmin")) {
    return "super_admin";
  }
  if (normalized.includes("admin")) {
    return "admin";
  }
  if (normalized.includes("analyst") || normalized.includes("marketing")) {
    return "analyst_marketing";
  }
  if (normalized.includes("support_agent") || normalized.includes("support")) {
    return "support_agent";
  }
  if (normalized.includes("client")) {
    return "client";
  }

  // Unknown/legacy roles get the least-privileged portal.
  return "client";
}

export function getRoleHomeRoute(primaryRole: PrimaryRole): string {
  switch (primaryRole) {
    case "super_admin":
      return "/super-admin";
    case "admin":
      return "/dashboard";
    case "analyst_marketing":
      return "/analytics";
    case "support_agent":
      return "/tickets";
    case "client":
      return "/client/dashboard";
    default:
      return "/client/dashboard";
  }
}

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  accessToken: string | null;
  isHydrating: boolean;
  /** Clerk session token provider — registered by ClerkAuthBridge. */
  clerkGetToken: (() => Promise<string | null>) | null;
  setUser: (user: User) => void;
  clearAuth: () => void;
  setAuth: (accessToken: string, user: User) => void;
  hydrateFromStorage: () => boolean;
  setHydrated: (hydrated: boolean) => void;
  setClerkGetToken: (fn: (() => Promise<string | null>) | null) => void;
}

function getStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = sessionStorage.getItem("user");
    if (stored) return JSON.parse(stored) as User;
  } catch {
    // ignore parse errors
  }
  return null;
}

function getStoredAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem("accessToken");
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  accessToken: null,
  isHydrating: true,
  clerkGetToken: null,
  setUser: (user) => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("user", JSON.stringify(user));
    }
    set({ user, isAuthenticated: true });
  },
  clearAuth: () => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("user");
      sessionStorage.removeItem("accessToken");
      sessionStorage.removeItem("refreshToken");
      try {
        // Remove cookies with multiple variations to ensure complete cleanup
        Cookies.remove("access_token", { path: "/" });
        Cookies.remove("access_token", { path: "/", domain: window.location.hostname });
        Cookies.remove("refresh_token", { path: "/" });
        Cookies.remove("refresh_token", { path: "/", domain: window.location.hostname });
        // Also try removing without path
        Cookies.remove("access_token");
        Cookies.remove("refresh_token");
      } catch {
        // ignore cookie remove errors
      }
    }
    set({ user: null, isAuthenticated: false, accessToken: null, isHydrating: false });
  },
  setAuth: (accessToken, user) => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("user", JSON.stringify(user));
      if (accessToken) {
        sessionStorage.setItem("accessToken", accessToken);
        // Also set cookie so Next.js proxy.ts can read it on navigation
        try {
          Cookies.set("access_token", accessToken, {
            path: "/",
            sameSite: "lax",
            secure: window.location.protocol === "https:",
            // Don't set httpOnly here (JS can't set httpOnly cookies),
            // the backend also sets the HttpOnly version via Set-Cookie header
          });
        } catch {
          // ignore cookie set errors
        }
      }
    }
    set({ user, isAuthenticated: true, accessToken, isHydrating: false });
  },
  hydrateFromStorage: () => {
    // Idempotency guard: if already hydrated, skip to prevent re-render loops
    const currentState = useAuthStore.getState();
    if (currentState.user) {
      set({ isHydrating: false });
      return true;
    }

    const user = getStoredUser();
    let accessToken = getStoredAccessToken();
    if (!accessToken && typeof window !== "undefined") {
      accessToken = Cookies.get("access_token") || null;
    }
    if (user) {
      set({ user, isAuthenticated: true, accessToken, isHydrating: false });
      return true;
    }
    set({ isHydrating: false });
    return false;
  },
  setHydrated: (hydrated) => {
    set({ isHydrating: !hydrated });
  },
  setClerkGetToken: (fn) => {
    set({ clerkGetToken: fn });
  },
}));

export default useAuthStore;



