import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export default async function OnboardingPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070a13] px-4 py-16 text-slate-100">
      <section className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#0b101d] p-8 text-center shadow-2xl sm:p-10">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" strokeLinecap="round" />
          </svg>
        </div>
        <p className="mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Registration received</p>
        <h1 className="mt-3 text-2xl font-bold text-white sm:text-3xl">Your account is awaiting approval</h1>
        <p className="mt-4 text-sm leading-7 text-slate-400">
          Your account has been created. An AgencyOS administrator must review and activate your client access before the portal becomes available.
        </p>
        <p className="mt-2 text-sm leading-7 text-slate-400">
          You can sign in after your access has been approved.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link href="/" className="rounded-full border border-white/10 px-6 py-3 text-sm font-semibold text-slate-200 transition-colors hover:bg-white/5">
            Back to website
          </Link>
          <Link href="/sign-in" className="rounded-full bg-gradient-to-r from-primary to-secondary px-6 py-3 text-sm font-bold text-black transition-opacity hover:opacity-90">
            Go to login
          </Link>
        </div>
      </section>
    </main>
  );
}
