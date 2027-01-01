import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export type PrimaryRole =
  | "super_admin"
  | "admin"
  | "analyst_marketing"
  | "support_agent"
  | "client";

function decodeJwtPayload(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = atob(base64);
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function isTokenExpired(payload: any): boolean {
  // Legacy token claims are decoded here only for UI routing; the API still
  // performs cryptographic verification. Missing expiry must fail closed.
  if (!Number.isFinite(payload?.exp)) return true;
  return Date.now() >= payload.exp * 1000;
}

function getUserPrimaryRole(roles: string[] = []): PrimaryRole | null {
  const normalized = roles.map((r) => r.toLowerCase().trim());
  if (normalized.includes("super_admin") || normalized.includes("superadmin")) return "super_admin";
  if (normalized.includes("admin")) return "admin";
  if (normalized.includes("analyst") || normalized.includes("marketing")) return "analyst_marketing";
  if (normalized.includes("support_agent") || normalized.includes("support")) return "support_agent";
  if (normalized.includes("client")) return "client";
  return "client";
}

/** Maps a Clerk org role key (e.g. "org:sales_agent") to the app's PrimaryRole. */
function clerkOrgRoleToPrimary(orgRole: string | null | undefined): PrimaryRole | null {
  if (!orgRole) return null;
  const key = orgRole.toLowerCase().replace(/^org:/, "").trim();
  switch (key) {
    case "super_admin":
    case "superadmin":
      return "super_admin";
    case "admin":
      return "admin";
    case "analyst_marketing":
    case "analyst":
    case "marketing":
      return "analyst_marketing";
    case "support_agent":
    case "support":
      return "support_agent";
    case "client":
      return "client";
    case "member":
      return "client";
    default:
      return null;
  }
}

function getRoleHomeRoute(role: PrimaryRole): string {
  switch (role) {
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
      return "/login";
  }
}

function getAccessToken(request: NextRequest): string | null {
  const accessToken = request.cookies.get("access_token")?.value;
  if (accessToken) return accessToken;

  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.substring(7);
  }
  return null;
}

function routeClassifiers(pathname: string) {
  const isAuthPage =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/sign-in") ||
    pathname.startsWith("/sign-up") ||
    pathname.startsWith("/auth/callback");
  const isLogoutPage = pathname === "/logout";

  const isSuperAdminRoute = pathname.startsWith("/super-admin");
  const isClientRoute = pathname.startsWith("/client");
  const isSupportRoute = pathname.startsWith("/tickets");
  const isAdminDashboardRoute =
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/analytics") ||
    pathname.startsWith("/projects") ||
    pathname.startsWith("/clients") ||
    pathname.startsWith("/billing") ||
    pathname.startsWith("/finance") ||
    pathname.startsWith("/automation") ||
    pathname.startsWith("/ai") ||
    pathname.startsWith("/erp") ||
    pathname.startsWith("/settings");

  const isProtected =
    isSuperAdminRoute ||
    isClientRoute ||
    isSupportRoute ||
    isAdminDashboardRoute;

  return { isAuthPage, isLogoutPage, isProtected, isSuperAdminRoute, isClientRoute, isSupportRoute };
}

/** Applies role-based routing for an authenticated session (Clerk or legacy). */
function applyRoleRouting(
  request: NextRequest,
  primaryRole: PrimaryRole,
  pathname: string,
): NextResponse {
  const r = routeClassifiers(pathname);
  const homeRoute = getRoleHomeRoute(primaryRole);

  if (r.isAuthPage && !pathname.startsWith("/auth/callback")) {
    return NextResponse.redirect(new URL(homeRoute, request.url));
  }

  if (pathname === "/") {
    return NextResponse.redirect(new URL(homeRoute, request.url));
  }

  if (primaryRole === "super_admin" || primaryRole === "admin") {
    if (primaryRole === "admin" && r.isSuperAdminRoute) {
      return NextResponse.redirect(new URL(homeRoute, request.url));
    }
    return NextResponse.next();
  }

  if (primaryRole === "client") {
    if (!r.isClientRoute) {
      return NextResponse.redirect(new URL("/client/dashboard", request.url));
    }
    return NextResponse.next();
  }

  if (primaryRole === "support_agent") {
    if (!r.isSupportRoute) {
      return NextResponse.redirect(new URL("/tickets", request.url));
    }
    return NextResponse.next();
  }

  return NextResponse.next();
}

async function handleRequest(auth: { userId: string | null; orgRole?: string | null }, request: NextRequest) {
  const { pathname } = request.nextUrl;
  const r = routeClassifiers(pathname);

  if (r.isLogoutPage) {
    const response = NextResponse.redirect(new URL("/login", request.url));
    response.cookies.delete("access_token");
    response.cookies.delete("refresh_token");
    return response;
  }

  // --- Clerk session path ---
  // orgRole is only present once the user has selected an organization;
  // users without an active org fall through to the legacy checks and end
  // up on /login, where Clerk's SignIn handles organization selection.
  if (auth.userId) {
    const primaryRole = clerkOrgRoleToPrimary(auth.orgRole);
    if (primaryRole) {
      return applyRoleRouting(request, primaryRole, pathname);
    }
    if (r.isProtected) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // --- Legacy JWT cookie path (pre-Clerk sessions) ---
  const accessToken = getAccessToken(request);
  let token: string | null = null;
  let tokenExpired = false;

  if (accessToken) {
    token = accessToken;
    const payload = decodeJwtPayload(accessToken);
    if (payload) {
      tokenExpired = isTokenExpired(payload);
      if (tokenExpired) {
        token = null;
      }
    }
  }

  if (!token && r.isProtected) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (token && !tokenExpired) {
    const payload = decodeJwtPayload(token);
    const roles: string[] = payload?.roles || [];
    const primaryRole = getUserPrimaryRole(roles);
    if (primaryRole) {
      return applyRoleRouting(request, primaryRole, pathname);
    }
    if (r.isProtected || pathname === "/") {
      return NextResponse.redirect(new URL("/unauthorized", request.url));
    }
    return NextResponse.next();
  }

  if (pathname === "/") {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export default clerkMiddleware(async (auth, request) => {
  const session = await auth();
  return handleRequest(
    { userId: session.userId, orgRole: session.orgRole },
    request,
  );
});

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|favicon.png|.*\\..*).*)",
  ],
};
