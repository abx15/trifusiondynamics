import Link from "next/link";
import Image from "next/image";
import type { ReactNode } from "react";

/**
 * Branded shell for public auth pages (sign-in / sign-up).
 * Matches the agency-web dark theme with the cyan/blue brand gradient.
 */
export default function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#070a13] px-4 py-16">
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-primary/10 blur-3xl" />
        <div className="absolute -bottom-40 -right-24 h-80 w-80 rounded-full bg-secondary/10 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.04),transparent_45%)]" />
      </div>

      <div className="relative w-full max-w-md">
        {/* Brand */}
        <Link href="/" className="group mb-8 flex flex-col items-center gap-3">
          <div className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] shadow-lg shadow-black/30 transition-transform duration-300 group-hover:scale-105">
            <Image
              src="/logo.png"
              alt="Trifusion Dynamics"
              width={48}
              height={48}
              className="object-contain"
              priority
            />
          </div>
          <div className="text-center">
            <p className="font-display text-xl font-bold tracking-tight text-white">
              Trifusion<span className="font-normal text-primary">Dynamics</span>
            </p>
            <p className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.22em] text-slate-500">
              Client Portal
            </p>
          </div>
        </Link>

        {/* Card */}
        <div className="rounded-3xl border border-white/10 bg-[#0b101d]/90 p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-8">
          {children}
        </div>

        <p className="mt-6 text-center text-xs text-slate-500">
          By continuing you agree to our{" "}
          <Link href="/terms-of-service" className="text-primary hover:underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy-policy" className="text-primary hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
