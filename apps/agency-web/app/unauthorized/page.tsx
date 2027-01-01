import Link from "next/link";
import { ShieldAlert, ArrowLeft } from "lucide-react";

export const metadata = {
  title: "Access Denied",
};

export default function UnauthorizedPage() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0b101d]/90 p-8 text-center shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/10">
          <ShieldAlert className="h-8 w-8 text-red-400" />
        </div>
        <h1 className="font-display text-2xl font-bold text-white">Access Denied</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          You don&apos;t have permission to view this page. If you believe this is a
          mistake, contact your administrator or{" "}
          <Link href="/contact" className="text-primary hover:underline">
            reach out to us
          </Link>
          .
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-primary to-secondary px-6 py-3 text-sm font-semibold text-black transition-opacity hover:opacity-90"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          <Link
            href="/contact"
            className="inline-flex items-center justify-center gap-2 rounded-full border border-white/10 bg-white/5 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
          >
            Contact Support
          </Link>
        </div>
      </div>
    </div>
  );
}
