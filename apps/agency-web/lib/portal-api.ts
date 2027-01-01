"use client";

import { useCallback } from "react";
import { useAuth } from "@clerk/nextjs";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === "production"
    ? "https://trifusiondynamics-api.onrender.com/api"
    : "http://localhost:8000/api");

export class PortalApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Authenticated fetch helper for the client portal.
 * Attaches a fresh Clerk session token; the auth service resolves it to the
 * DB user (role, org, permissions) via AuthTokenService.
 */
export function usePortalApi() {
  const { getToken } = useAuth();

  const request = useCallback(
    async <T = unknown>(
      path: string,
      options: RequestInit & { params?: Record<string, string | number | undefined> } = {},
    ): Promise<T> => {
      const token = await getToken();
      if (!token) throw new PortalApiError(401, "Not authenticated");

      const { params, ...init } = options;
      const url = new URL(`${API_BASE}${path}`);
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
        }
      }

      const res = await fetch(url.toString(), {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init.headers || {}),
        },
      });

      if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
          const body = await res.json();
          if (body?.message) message = Array.isArray(body.message) ? body.message.join(", ") : String(body.message);
        } catch {
          /* keep default message */
        }
        throw new PortalApiError(res.status, message);
      }

      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    },
    [getToken],
  );

  const get = useCallback(
    <T = unknown>(path: string, params?: Record<string, string | number | undefined>) =>
      request<T>(path, { method: "GET", params }),
    [request],
  );

  const post = useCallback(
    <T = unknown>(path: string, body?: unknown) =>
      request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
    [request],
  );

  return { get, post, request };
}

/** Normalize paginated/list responses from the API. */
export function listItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === "object") {
    const p = payload as Record<string, unknown>;
    if (Array.isArray(p.data)) return p.data as T[];
    if (Array.isArray(p.items)) return p.items as T[];
    if (Array.isArray(p.results)) return p.results as T[];
  }
  return [];
}
