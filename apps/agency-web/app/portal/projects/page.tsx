"use client";

import * as React from "react";
import { FolderKanban, Loader2, Calendar } from "lucide-react";
import { usePortalApi, listItems } from "@/lib/portal-api";

interface ProjectItem {
  id: string;
  name: string;
  description?: string;
  status: string;
  priority?: string;
  startDate?: string;
  dueDate?: string;
  budget?: number;
  _count?: { tasks?: number };
  milestones?: { id: string; title: string; completed: boolean }[];
}

const STATUS_COLORS: Record<string, string> = {
  PLANNING: "bg-blue-500/15 text-blue-300",
  ACTIVE: "bg-emerald-500/15 text-emerald-300",
  ON_HOLD: "bg-amber-500/15 text-amber-300",
  COMPLETED: "bg-slate-500/15 text-slate-300",
  CANCELLED: "bg-red-500/15 text-red-300",
};

const PRIORITY_COLORS: Record<string, string> = {
  LOW: "text-slate-400",
  MEDIUM: "text-blue-300",
  HIGH: "text-amber-300",
  URGENT: "text-red-300",
};

export default function PortalProjectsPage() {
  const { get } = usePortalApi();
  const [projects, setProjects] = React.useState<ProjectItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    get("/projects", { limit: 50 })
      .then((r) => setProjects(listItems<ProjectItem>(r)))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [get]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Projects</h1>
        <p className="mt-1 text-sm text-slate-400">Your active and completed projects.</p>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-sm text-red-300">{error}</div>
      ) : projects.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#0b101d] px-6 py-14 text-center">
          <FolderKanban className="h-10 w-10 text-slate-600" />
          <p className="text-sm text-slate-400">No projects assigned yet.</p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {projects.map((p) => {
            const milestones = p.milestones || [];
            const done = milestones.filter((m) => m.completed).length;
            const pct = milestones.length ? Math.round((done / milestones.length) * 100) : null;
            return (
              <article key={p.id} className="flex flex-col rounded-2xl border border-white/10 bg-[#0b101d] p-6 transition-colors hover:border-primary/25">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-base font-semibold text-white">{p.name}</h2>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATUS_COLORS[p.status] || "bg-slate-500/15 text-slate-300"}`}>
                    {p.status.replace(/_/g, " ")}
                  </span>
                </div>
                {p.description && <p className="mt-2 line-clamp-2 text-sm text-slate-400">{p.description}</p>}

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  {p.priority && <span className={PRIORITY_COLORS[p.priority] || ""}>{p.priority} priority</span>}
                  {p._count?.tasks != null && <span>{p._count.tasks} tasks</span>}
                  {p.dueDate && (
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" /> Due {new Date(p.dueDate).toLocaleDateString()}
                    </span>
                  )}
                </div>

                {pct !== null && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex justify-between text-[11px] text-slate-500">
                      <span>Milestones</span><span>{done}/{milestones.length}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full rounded-full bg-gradient-to-r from-primary to-secondary transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
