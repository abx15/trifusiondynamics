"use client";

import * as React from "react";
import { Ticket, Plus, Loader2, X, Send } from "lucide-react";
import { usePortalApi, listItems, PortalApiError } from "@/lib/portal-api";

interface TicketItem {
  id: string;
  ticketNumber: string;
  title: string;
  description?: string;
  status: string;
  priority: string;
  category?: string;
  createdAt: string;
  updatedAt: string;
}

interface TicketComment {
  id: string;
  content: string;
  authorName?: string;
  isInternal?: boolean;
  createdAt: string;
}

const STATUS_COLORS: Record<string, string> = {
  OPEN: "bg-blue-500/15 text-blue-300",
  ASSIGNED: "bg-indigo-500/15 text-indigo-300",
  IN_PROGRESS: "bg-amber-500/15 text-amber-300",
  WAITING_FOR_CLIENT: "bg-orange-500/15 text-orange-300",
  RESOLUTION_SUBMITTED: "bg-cyan-500/15 text-cyan-300",
  RESOLVED: "bg-emerald-500/15 text-emerald-300",
  CLOSED: "bg-slate-500/15 text-slate-300",
  CANCELLED: "bg-red-500/15 text-red-300",
  REOPENED: "bg-rose-500/15 text-rose-300",
};

const PRIORITY_COLORS: Record<string, string> = {
  LOW: "text-slate-400",
  MEDIUM: "text-blue-300",
  HIGH: "text-amber-300",
  URGENT: "text-orange-300",
  CRITICAL: "text-red-300",
};

const CATEGORIES = ["GENERAL", "TECHNICAL", "BILLING", "ACCOUNT", "BUG_REPORT", "FEATURE_REQUEST"];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export default function PortalTicketsPage() {
  const { get, post } = usePortalApi();
  const [tickets, setTickets] = React.useState<TicketItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [showForm, setShowForm] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({ title: "", description: "", category: "GENERAL", priority: "MEDIUM" });

  const [selected, setSelected] = React.useState<TicketItem | null>(null);
  const [comments, setComments] = React.useState<TicketComment[]>([]);
  const [commentsLoading, setCommentsLoading] = React.useState(false);
  const [reply, setReply] = React.useState("");
  const [replying, setReplying] = React.useState(false);

  const load = React.useCallback(() => {
    setLoading(true);
    get("/tickets", { limit: 50 })
      .then((r) => setTickets(listItems<TicketItem>(r)))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [get]);

  React.useEffect(() => { load(); }, [load]);

  const openTicket = async (t: TicketItem) => {
    setSelected(t);
    setComments([]);
    setCommentsLoading(true);
    try {
      const res = await get(`/tickets/${t.id}`);
      const detail = (res as { ticket?: TicketItem & { comments?: TicketComment[] } }).ticket ?? (res as TicketItem & { comments?: TicketComment[] });
      if (detail && "comments" in detail && Array.isArray((detail as { comments?: TicketComment[] }).comments)) {
        setComments((detail as { comments: TicketComment[] }).comments);
      }
      // Fallback: activities endpoint may carry the thread
      if (!comments.length) {
        try {
          const acts = await get(`/tickets/${t.id}/activities`, { limit: 50 });
          const list = listItems<{ content?: string; comment?: string; createdAt: string; authorName?: string }>(acts);
          const mapped = list
            .filter((a) => a.content || a.comment)
            .map((a, i) => ({ id: `a-${i}`, content: (a.content || a.comment)!, authorName: a.authorName, createdAt: a.createdAt }));
          if (mapped.length) setComments(mapped);
        } catch { /* comments optional */ }
      }
    } catch { /* detail fetch optional */ }
    finally { setCommentsLoading(false); }
  };

  const submitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      await post("/tickets", {
        title: form.title,
        description: form.description,
        category: form.category,
        priority: form.priority,
        type: "CLIENT_SUPPORT",
        source: "CLIENT_PORTAL",
      });
      setShowForm(false);
      setForm({ title: "", description: "", category: "GENERAL", priority: "MEDIUM" });
      load();
    } catch (err) {
      setFormError(err instanceof PortalApiError ? err.message : "Failed to create ticket");
    } finally {
      setSubmitting(false);
    }
  };

  const sendReply = async () => {
    if (!selected || !reply.trim()) return;
    setReplying(true);
    try {
      await post(`/tickets/${selected.id}/comments`, { content: reply.trim(), isInternal: false });
      setReply("");
      openTicket(selected);
    } catch { /* ignore */ }
    finally { setReplying(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">My Tickets</h1>
          <p className="mt-1 text-sm text-slate-400">Raise a request and track its progress.</p>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-primary to-secondary px-5 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90"
        >
          {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {showForm ? "Close" : "New Ticket"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={submitTicket} className="rounded-2xl border border-white/10 bg-[#0b101d] p-6">
          <h2 className="mb-4 text-sm font-semibold text-white">Raise a support ticket</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Title</label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Brief summary of your request"
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-primary/50 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Category</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0b101d] px-4 py-2.5 text-sm text-white focus:border-primary/50 focus:outline-none"
              >
                {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0b101d] px-4 py-2.5 text-sm text-white focus:border-primary/50 focus:outline-none"
              >
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Description</label>
              <textarea
                required
                rows={4}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Describe the issue or request in detail…"
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-primary/50 focus:outline-none"
              />
            </div>
          </div>
          {formError && <p className="mt-3 text-sm text-red-400">{formError}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-primary to-secondary px-6 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Submit Ticket
          </button>
        </form>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        {/* List */}
        <div className={`rounded-2xl border border-white/10 bg-[#0b101d] ${selected ? "lg:col-span-3" : "lg:col-span-5"}`}>
          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
          ) : error ? (
            <p className="px-6 py-8 text-sm text-red-400">{error}</p>
          ) : tickets.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <Ticket className="h-10 w-10 text-slate-600" />
              <p className="text-sm text-slate-400">No tickets yet.</p>
            </div>
          ) : (
            <ul className="divide-y divide-white/5">
              {tickets.map((t) => (
                <li key={t.id}>
                  <button
                    onClick={() => openTicket(t)}
                    className={`flex w-full items-center justify-between gap-4 px-6 py-4 text-left transition-colors hover:bg-white/[0.03] ${selected?.id === t.id ? "bg-primary/[0.06]" : ""}`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{t.title}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {t.ticketNumber} · {t.category?.replace(/_/g, " ") || "General"} · {new Date(t.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`text-[11px] font-semibold ${PRIORITY_COLORS[t.priority] || "text-slate-400"}`}>{t.priority}</span>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATUS_COLORS[t.status] || "bg-slate-500/15 text-slate-300"}`}>
                        {t.status.replace(/_/g, " ")}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Detail */}
        {selected && (
          <div className="flex flex-col rounded-2xl border border-white/10 bg-[#0b101d] lg:col-span-2">
            <div className="border-b border-white/10 px-6 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{selected.ticketNumber}</p>
                  <h2 className="mt-1 truncate text-base font-semibold text-white">{selected.title}</h2>
                </div>
                <button onClick={() => setSelected(null)} className="rounded-lg p-1.5 text-slate-500 hover:bg-white/10 hover:text-white" aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATUS_COLORS[selected.status] || "bg-slate-500/15 text-slate-300"}`}>{selected.status.replace(/_/g, " ")}</span>
                <span className={`rounded-full bg-white/5 px-2.5 py-1 text-[11px] font-semibold ${PRIORITY_COLORS[selected.priority]}`}>{selected.priority}</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4">
              {selected.description && (
                <p className="mb-4 whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{selected.description}</p>
              )}
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Updates</p>
              {commentsLoading ? (
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              ) : comments.length === 0 ? (
                <p className="text-sm text-slate-500">No updates yet.</p>
              ) : (
                <ul className="space-y-3">
                  {comments.map((c) => (
                    <li key={c.id} className="rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3">
                      <p className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-medium text-slate-300">{c.authorName || "Support"}</span>
                        <span>{new Date(c.createdAt).toLocaleString()}</span>
                      </p>
                      <p className="whitespace-pre-wrap text-sm text-slate-300">{c.content}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-white/10 p-4">
              <div className="flex gap-2">
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendReply()}
                  placeholder="Write a reply…"
                  className="flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-primary/50 focus:outline-none"
                />
                <button
                  onClick={sendReply}
                  disabled={replying || !reply.trim()}
                  className="rounded-xl bg-primary px-4 text-black transition-opacity hover:opacity-90 disabled:opacity-40"
                  aria-label="Send reply"
                >
                  {replying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
