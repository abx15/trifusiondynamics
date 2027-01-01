"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useAuth, UserButton } from "@clerk/nextjs";
import {
  LayoutDashboard,
  Ticket,
  FolderKanban,
  Settings,
  ArrowLeft,
  Loader2,
  Menu,
  X,
} from "lucide-react";
import { usePortalApi } from "@/lib/portal-api";

const NAV = [
  { href: "/portal", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/portal/tickets", label: "My Tickets", icon: Ticket },
  { href: "/portal/projects", label: "Projects", icon: FolderKanban },
  { href: "/portal/settings", label: "Settings", icon: Settings },
];

interface PortalUser {
  id: string;
  name?: string;
  email?: string;
  roles?: string[];
  organization?: { name?: string } | null;
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { get } = usePortalApi();
  const [user, setUser] = React.useState<PortalUser | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      router.replace("/sign-in");
      return;
    }
    get<{ user: PortalUser }>("/auth/me")
      .then((res) => setUser(res.user))
      .catch(() => router.replace("/sign-in"))
      .finally(() => setLoading(false));
  }, [isLoaded, isSignedIn, get, router]);

  if (!isLoaded || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070a13]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isSignedIn || !user) return null;

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname.startsWith(href);

  const navContent = (
    <>
      <div className="flex items-center gap-3 px-5 py-6">
        <Link href="/" className="flex items-center gap-2.5">
          <Image src="/logo.png" alt="Trifusion Dynamics" width={36} height={36} className="rounded-xl" />
          <span className="font-display text-base font-bold text-white">
            Trifusion<span className="font-normal text-primary">Dynamics</span>
          </span>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-500">
          Client Portal
        </p>
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
              isActive(item.href, item.exact)
                ? "bg-primary/10 text-primary"
                : "text-slate-300 hover:bg-white/[0.05] hover:text-white"
            }`}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="space-y-3 border-t border-white/10 p-4">
        <div className="flex items-center gap-3 px-1">
          <UserButton />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{user.name || user.email}</p>
            <p className="truncate text-xs text-slate-500">{user.organization?.name || "Client"}</p>
          </div>
        </div>
        <Link
          href="/"
          className="flex items-center gap-2 px-1 text-xs text-slate-500 transition-colors hover:text-slate-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to website
        </Link>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-[#070a13] text-slate-100">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-white/10 bg-[#0b101d] lg:flex">
        {navContent}
      </aside>

      {/* Mobile top bar */}
      <div className="fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between border-b border-white/10 bg-[#0b101d]/95 px-4 backdrop-blur lg:hidden">
        <Link href="/" className="flex items-center gap-2">
          <Image src="/logo.png" alt="Trifusion Dynamics" width={30} height={30} className="rounded-lg" />
          <span className="font-display text-sm font-bold text-white">
            Trifusion<span className="font-normal text-primary">Dynamics</span>
          </span>
        </Link>
        <button
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg p-2 text-slate-300 hover:bg-white/10"
          aria-label="Toggle menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col border-r border-white/10 bg-[#0b101d]">
            {navContent}
          </aside>
        </div>
      )}

      <main className="flex-1 px-4 pb-10 pt-20 sm:px-6 lg:ml-64 lg:px-10 lg:pt-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
