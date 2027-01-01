"use client";

import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, Activity, Cpu, Database, CheckCircle2, XCircle } from "lucide-react";
import { useAiUsage, useAiProviders } from "@/lib/hooks";

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold mt-1">{value}</p>
        {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default function AiUsagePage() {
  const { data: usage, isLoading: usageLoading } = useAiUsage(30);
  const { data: providers, isLoading: providersLoading } = useAiProviders();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="AI Platform"
        breadcrumbs={[{ label: "AI Platform" }, { label: "Usage & Providers" }]}
      />
      <p className="-mt-4 text-sm text-muted-foreground">
        Provider status, token consumption and request telemetry (last 30 days).
      </p>

      {usageLoading || providersLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
      ) : (
        <>
          {/* Usage stats */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Requests" value={usage?.requests ?? 0} />
            <Stat label="Total tokens" value={usage?.totalTokens?.toLocaleString() ?? 0} />
            <Stat label="Failures" value={usage?.failures ?? 0} hint="non-success responses" />
            <Stat label="Avg tokens/request" value={usage?.requests ? Math.round((usage.totalTokens ?? 0) / usage.requests) : 0} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Provider status */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Cpu className="h-4 w-4" /> LLM Providers
                </CardTitle>
                <CardDescription>Key material is never exposed — only configuration status.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {Object.entries(providers?.chat ?? {}).map(([name, p]) => (
                  <div key={name} className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                    <div>
                      <p className="text-sm font-medium capitalize">{name}</p>
                      {p.prefix && <p className="text-xs text-muted-foreground font-mono">{p.prefix}</p>}
                    </div>
                    {p.configured ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"><CheckCircle2 className="h-3 w-3" />Configured</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"><XCircle className="h-3 w-3" />Not set</span>
                    )}
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <div>
                    <p className="text-sm font-medium">Embeddings</p>
                    <p className="text-xs text-muted-foreground">
                      {providers?.embeddings?.status === "ok"
                        ? `${providers.embeddings.provider} / ${providers.embeddings.model}`
                        : providers?.embeddings?.error ?? "not configured"}
                    </p>
                  </div>
                  {providers?.embeddings?.status === "ok" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"><CheckCircle2 className="h-3 w-3" />Ready</span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">Off</span>
                  )}
                </div>
                <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <div>
                    <p className="text-sm font-medium flex items-center gap-1.5"><Database className="h-3.5 w-3.5" />Pinecone</p>
                    <p className="text-xs text-muted-foreground">
                      {providers?.vectorStore?.index ?? "agencyos-knowledge"}
                      {providers?.vectorStore?.vectors != null && ` · ${providers.vectorStore.vectors} vectors`}
                    </p>
                  </div>
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${providers?.vectorStore?.status === "ok" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>
                    {providers?.vectorStore?.status ?? "unknown"}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Model breakdown */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Activity className="h-4 w-4" /> Usage by Model
                </CardTitle>
                <CardDescription>Token consumption per provider/model.</CardDescription>
              </CardHeader>
              <CardContent>
                {(usage?.byModel ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No usage recorded yet. Chat requests will appear here.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(usage?.byModel ?? []).map((m, i) => (
                      <div key={i} className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5 text-sm">
                        <div>
                          <p className="font-medium">{m.provider} / {m.model ?? "default"}</p>
                          <p className="text-xs text-muted-foreground">{m.requests} requests</p>
                        </div>
                        <span className="font-mono text-xs">{m.tokens?.toLocaleString()} tokens</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
