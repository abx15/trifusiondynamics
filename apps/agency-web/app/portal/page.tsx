"use client";

import * as React from "react";
import Link from "next/link";
import { Ticket, FolderKanban, Clock, ArrowRight, Loader2 } from "lucide-react";
import { usePortalApi, listItems } from "@/lib/portal-api";

interface TicketItem {
  id: string;
  ticketNumber: string;
  title: string;
  status: string;
  priority: string;
  createdAt: string;
}

interface ProjectItem {
  id: string;
  name: string;
  status: string;
  priority?: string;
  dueDate?: string;
  _count?: { tasks?: number };
}

const statusColor: Record<string, string> = {
  OPEN: "bg-blue-500/15 text-blue-300",
  ASSIGNED: "bg-indigo-500/15 text-indigo-300",
  IN_PROGRESS: "bg-amber-500/15 text-amber-300",
  RESOLVED: "bg-emerald-500/15 text-emerald-300",
  CLOSED: "bg-slate-500/15 text-slate-300",
  ACTIVE: "bg-emerald-500/15 text-emerald-300",
  COMPLETED: "bg-emerald-500/15 text-emerald-300",
  PLANNING: "bg-blue-500/15 text-blue-300",
  ON_HOLD: "bg-amber-500/15 text-amber-300",
  CANCELLED: "bg-red-500/15 text-red-300",
};

export default function PortalDashboardPage() {
  const { get } = usePortalApi();
  const [tickets, setTickets] = React.useState<TicketItem[]>([]);
  const [projects, setProjects] = React.useState<ProjectItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    Promise.all([
      get("/tickets", { limit: 5 }).then((r) => listItems<TicketItem>(r)).catch(() => []),
      get("/projects", { limit: 5 }).then((r) => listItems<ProjectItem>(r)).catch(() => []),
    ])
      .then(([t, p]) => {
        setTickets(t);
        setProjects(p);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [get]);

  const openTickets = tickets.filter((t) => !["RESOLVED", "CLOSED", "CANCELLED"].includes(t.status));
  const activeProjects = projects.filter((p) => p.status === "ACTIVE" || p.status === "PLANNING" || p.status === "ON_HOLD");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-400">Track your projects and support requests in one place.</p>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-sm text-red-300">{error}</div>
      ) : (
        <>
          {/* Stats */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Link href="/portal/tickets" className="group rounded-2xl border border-white/10 bg-[#0b101d] p-6 transition-colors hover:border-primary/30">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Open Tickets</span>
                <Ticket className="h-5 w-5 text-primary" />
              </div>
              <p className="mt-3 text-3xl font-bold text-white">{openTickets.length}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-400 group-hover:text-primary">
                View all <ArrowRight className="h-3 w-3" />
              </p>
            </Link>
            <Link href="/portal/projects" className="group rounded-2xl border border-white/10 bg-[#0b101d] p-6 transition-colors hover:border-primary/30">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Active Projects</span>
                <FolderKanban className="h-5 w-5 text-primary" />
              </div>
              <p className="mt-3 text-3xl font-bold text-white">{activeProjects.length}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-400 group-hover:text-primary">
                View all <ArrowRight className="h-3 w-3" />
              </p>
            </Link>
          </div>

          {/* Recent tickets */}
          <section className="rounded-2xl border border-white/10 bg-[#0b101d]">
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Clock className="h-4 w-4 text-primary" /> Recent Tickets
              </h2>
              <Link href="/portal/tickets" className="text-xs font-medium text-primary hover:underline">View all</Link>
            </div>
            {tickets.length === 0 ? (
              <p className="px-6 py-8 text-sm text-slate-500">No tickets yet. <Link href="/portal/tickets" className="text-primary hover:underline">Raise your first ticket</Link>.</p>
            ) : (
              <ul className="divide-y divide-white/5">
                {tickets.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-4 px-6 py-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{t.title}</p>
                      <p className="text-xs text-slate-500">{t.ticketNumber} · {new Date(t.createdAt).toLocaleDateString()}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusColor[t.status] || "bg-slate-500/15 text-slate-300"}`}>
                      {t.status.replace(/_/g, " ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Recent projects */}
          <section className="rounded-2xl border border-white/10 bg-[#0b101d]">
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <FolderKanban className="h-4 w-4 text-primary" /> Recent Projects
              </h2>
              <Link href="/portal/projects" className="text-xs font-medium text-primary hover:underline">View all</Link>
            </div>
            {projects.length === 0 ? (
              <p className="px-6 py-8 text-sm text-slate-500">No projects yet.</p>
            ) : (
              <ul className="divide-y divide-white/5">
                {projects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-4 px-6 py-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{p.name}</p>
                      <p className="text-xs text-slate-500">
                        {p._count?.tasks ? `${p._count.tasks} tasks` : ""}
                        {p.dueDate ? ` · Due ${new Date(p.dueDate).toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusColor[p.status] || "bg-slate-500/15 text-slate-300"}`}>
                      {p.status.replace(/_/g, " ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
