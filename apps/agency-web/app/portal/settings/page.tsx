"use client";

import * as React from "react";
import { User, Building2, ShieldCheck, Loader2 } from "lucide-react";
import { usePortalApi } from "@/lib/portal-api";

interface Profile {
  id: string;
  name?: string;
  email?: string;
  roles?: string[];
  permissions?: string[];
  organization?: { name?: string; slug?: string } | null;
  createdAt?: string;
}

export default function PortalSettingsPage() {
  const { get } = usePortalApi();
  const [user, setUser] = React.useState<Profile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    get<{ user: Profile }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [get]);

  if (loading) {
    return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  if (error || !user) {
    return <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-sm text-red-300">{error || "Profile unavailable"}</div>;
  }

  const rows = [
    { icon: User, label: "Full name", value: user.name || "—" },
    { icon: User, label: "Email", value: user.email || "—" },
    { icon: Building2, label: "Organization", value: user.organization?.name || "—" },
    { icon: ShieldCheck, label: "Roles", value: (user.roles || []).join(", ") || "client" },
    { icon: ShieldCheck, label: "Member since", value: user.createdAt ? new Date(user.createdAt).toLocaleDateString() : "—" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">Your account details.</p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0b101d]">
        <ul className="divide-y divide-white/5">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-4 px-6 py-4">
              <r.icon className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="w-36 shrink-0 text-sm text-slate-400">{r.label}</span>
              <span className="truncate text-sm font-medium text-white">{r.value}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-xs text-slate-500">
        To update your profile, password or connected accounts, use the account menu in the sidebar.
      </p>
    </div>
  );
}
