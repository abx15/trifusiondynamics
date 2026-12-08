"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldAlert,
  Loader2,
  CheckCircle2,
  Building,
  ChevronDown,
} from "lucide-react";
import { useAuthStore, getPrimaryRole, getRoleHomeRoute } from "@/lib/auth-store";
import { apiClient } from "@/lib/api-client";
import { toast } from "@/lib/toast";

export function LoginForm() {
  const router = useRouter();
  const [callbackUrl, setCallbackUrl] = useState<string | null>(null);

  const { setAuth } = useAuthStore();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [organizations, setOrganizations] = useState<Array<{id: string, name: string, slug: string}>>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [orgLoading, setOrgLoading] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const hasCheckedAuth = useRef(false);

  // Fetch organizations on mount
  useEffect(() => {
    const fetchOrgs = async () => {
      setOrgLoading(true);
      try {
        const response = await apiClient.get("/users/organizations/public");
        if (response.data && Array.isArray(response.data)) {
          setOrganizations(response.data);
          if (response.data.length > 0) {
            setSelectedOrgId(response.data[0].id);
          }
        }
      } catch (err) {
        console.error("Failed to fetch organizations:", err);
      } finally {
        setOrgLoading(false);
      }
    };
    fetchOrgs();
  }, []);

  // Read callbackUrl from URL on mount (avoids useSearchParams Suspense dependency)
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const cb = params.get("callbackUrl");
      if (cb) setCallbackUrl(cb);
    }
  }, []);

  // Auto-redirect if already authenticated — run only once on mount (non-blocking)
  useEffect(() => {
    if (hasCheckedAuth.current) return;
    hasCheckedAuth.current = true;

    try {
      const state = useAuthStore.getState();
      state.hydrateFromStorage();
      const storedUser = useAuthStore.getState().user;

      if (storedUser) {
        const primaryRole = getPrimaryRole(storedUser.roles);
        const homeRoute = callbackUrl || getRoleHomeRoute(primaryRole);
        
        console.log("Auto-redirect detected - User:", storedUser.name);
        console.log("User roles:", storedUser.roles);
        console.log("Primary role:", primaryRole);
        console.log("Home route:", homeRoute);
        
        // Only redirect if not already on login page (avoid redirect loops)
        if (typeof window !== 'undefined' && window.location.pathname === '/login') {
          console.log("Redirecting from login to dashboard...");
          router.replace(homeRoute);
        }
      }
    } catch (err) {
      console.error("Auth check error:", err);
    }
  }, []); // Empty deps: run only once on mount — prevents infinite re-render loop

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier || !password) {
      setError("Please fill in both email and password");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await apiClient.post("/auth/login", {
        email: identifier.trim(),
        password: password,
      });

      const { user: loggedInUser, accessToken } = response.data;

      if (!loggedInUser || !accessToken) {
        throw new Error("Invalid response received from authentication server");
      }

      // Persist to Zustand store and browser storage
      setAuth(accessToken, loggedInUser);

      const primaryRole = getPrimaryRole(loggedInUser.roles);
      const targetRoute = callbackUrl || getRoleHomeRoute(primaryRole);

      console.log("Login successful - User:", loggedInUser);
      console.log("User roles:", loggedInUser.roles);
      console.log("Primary role:", primaryRole);
      console.log("Target route:", targetRoute);
      console.log("Callback URL:", callbackUrl);

      setSuccess(`Authenticated as ${loggedInUser.name}! Routing to ${targetRoute}...`);
      toast.success(`Welcome back, ${loggedInUser.name}!`);

      // Use router.replace for client-side navigation (more reliable than window.location.href)
      // Cookies are already set by setAuth, so no delay needed
      console.log("Executing redirect to:", targetRoute);
      router.replace(targetRoute);
    } catch (err: any) {
      const serverMsg = err?.response?.data?.message || err?.message || "Login failed";
      if (err?.response?.status === 429 || serverMsg.includes("Too many failed attempts")) {
        setError("Too many failed attempts. Please wait 15 minutes before trying again.");
      } else if (err?.response?.status === 403 && serverMsg.includes("change your password")) {
        setError("You must change your password before continuing. Redirecting...");
        setTimeout(() => router.push("/settings"), 1500);
      } else if (err?.response?.status === 401) {
        setError("Invalid email or password. Please check your credentials.");
      } else {
        setError(`${serverMsg} (Status: ${err?.response?.status || 'Network Error'})`);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-xl bg-[#0b0f19]/95 backdrop-blur-2xl border border-slate-800/80 rounded-2xl shadow-2xl p-6 sm:p-8 relative overflow-hidden font-sans">
      {/* Decorative ambient lighting */}
      <div className="absolute -top-32 -left-32 w-64 h-64 bg-purple-600/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-64 h-64 bg-cyan-600/20 rounded-full blur-3xl pointer-events-none" />

      {/* Header & Logo */}
      <div className="text-center mb-6 relative z-10">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-500 to-cyan-400 p-0.5 shadow-lg shadow-purple-500/20 mb-3">
          <div className="w-full h-full bg-[#070a13] rounded-[14px] flex items-center justify-center overflow-hidden">
            <Image
              src="/logo.png"
              alt="Trifusion Logo"
              width={32}
              height={32}
              className="object-contain"
            />
          </div>
        </div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Trifusion-Dynamics</h1>
        <p className="text-xs text-purple-400 font-semibold tracking-wider uppercase mt-0.5">
          Enterprise Universal Access Portal
        </p>
        <p className="text-xs text-slate-400 mt-2">
          Enter your account credentials to sign in
        </p>
      </div>

      {/* Alerts */}
      {error && (
        <div className="mb-4 p-3.5 bg-red-950/60 border border-red-800/80 rounded-xl flex items-start gap-2.5 text-red-200 text-xs animate-shake relative z-10">
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="mb-4 p-3.5 bg-emerald-950/60 border border-emerald-800/80 rounded-xl flex items-start gap-2.5 text-emerald-200 text-xs relative z-10">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {/* Login Form */}
      <form ref={formRef} onSubmit={handleSubmit} className="space-y-4 relative z-10">
        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1.5 uppercase tracking-wider">
            Email Address or Phone
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
              <Mail className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="name@trifusiondynamics.com"
              className="w-full pl-10 pr-4 py-2.5 bg-slate-900/90 border border-slate-800 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-colors"
              disabled={isLoading}
              required
            />
          </div>
        </div>

        {/* Organization Selector */}
        {organizations.length > 0 && (
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5 uppercase tracking-wider">
              Organization
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <Building className="w-4 h-4" />
              </div>
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="w-full pl-10 pr-10 py-2.5 bg-slate-900/90 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-colors appearance-none cursor-pointer"
                disabled={isLoading || orgLoading}
              >
                {orgLoading ? (
                  <option value="" disabled>Loading organizations...</option>
                ) : (
                  organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} ({org.slug})
                    </option>
                  ))
                )}
              </select>
              <ChevronDown className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 pointer-events-none" />
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Password
            </label>
            <span
              onClick={() => toast.info("Please reset your password with your system administrator.")}
              className="text-xs text-purple-400 hover:text-purple-300 cursor-pointer transition-colors"
            >
              Forgot password?
            </span>
          </div>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
              <Lock className="w-4 h-4" />
            </div>
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full pl-10 pr-10 py-2.5 bg-slate-900/90 border border-slate-800 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-colors"
              disabled={isLoading}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-300 transition-colors"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="w-full py-3 px-4 bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-600 hover:from-purple-500 hover:via-indigo-500 hover:to-cyan-500 text-white text-sm font-semibold rounded-xl shadow-lg shadow-purple-600/25 transition-all duration-200 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer active:scale-[0.99] mt-2"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-white" />
              <span>Verifying & Signing In...</span>
            </>
          ) : (
            <span>Sign In to Unified Workspace</span>
          )}
        </button>

        <div className="flex items-center justify-between pt-1 relative z-10">
          <Link
            href="/register"
            className="text-xs text-purple-400 hover:text-purple-300 transition-colors"
          >
            Don't have an account? Register here
          </Link>
          <Link
            href="/"
            className="text-xs text-slate-500 hover:text-slate-300 transition-colors"
          >
            Back to home
          </Link>
        </div>
      </form>
    </div>
  );
}

export default LoginForm;
