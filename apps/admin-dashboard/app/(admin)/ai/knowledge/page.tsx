"use client";

import * as React from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";
import {
  BookOpen,
  Plus,
  Trash2,
  Loader2,
  FileText,
  Link2,
  Type,
  Upload,
  RefreshCw,
} from "lucide-react";
import {
  useKnowledgeDocuments,
  useAddTextKnowledge,
  useAddUrlKnowledge,
  useUploadKnowledge,
  useDeleteKnowledge,
  useKnowledgeIndexStatus,
  type KnowledgeDocument,
} from "@/lib/hooks";

const STATUS_CLASS: Record<string, string> = {
  ready: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  processing: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  pending: "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300",
  failed: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STATUS_CLASS[status] ?? STATUS_CLASS.pending}`}>
      {status}
    </span>
  );
}

export default function KnowledgeBasePage() {
  const { data: docs, isLoading, refetch, isRefetching } = useKnowledgeDocuments();
  const { data: indexStatus } = useKnowledgeIndexStatus();
  const addText = useAddTextKnowledge();
  const addUrl = useAddUrlKnowledge();
  const upload = useUploadKnowledge();
  const del = useDeleteKnowledge();

  const [textForm, setTextForm] = React.useState({ title: "", content: "", category: "" });
  const [urlForm, setUrlForm] = React.useState({ title: "", url: "", category: "" });
  const [file, setFile] = React.useState<File | null>(null);
  const [fileTitle, setFileTitle] = React.useState("");
  const [tab, setTab] = React.useState<"text" | "url" | "file">("text");

  const submitText = async () => {
    try {
      await addText.mutateAsync({
        title: textForm.title,
        content: textForm.content,
        category: textForm.category || undefined,
      });
      setTextForm({ title: "", content: "", category: "" });
      toast.success("Document indexed");
    } catch (e: any) {
      toast.error(e.response?.data?.detail || "Failed to index document");
    }
  };

  const submitUrl = async () => {
    try {
      await addUrl.mutateAsync({
        url: urlForm.url,
        title: urlForm.title || undefined,
        category: urlForm.category || undefined,
      });
      setUrlForm({ title: "", url: "", category: "" });
      toast.success("URL indexed");
    } catch (e: any) {
      toast.error(e.response?.data?.detail || "Failed to index URL");
    }
  };

  const submitFile = async () => {
    if (!file) return;
    try {
      await upload.mutateAsync({ file, title: fileTitle || undefined });
      setFile(null);
      setFileTitle("");
      toast.success("File indexed");
    } catch (e: any) {
      toast.error(e.response?.data?.detail || "Upload failed");
    }
  };

  const remove = async (doc: KnowledgeDocument) => {
    try {
      await del.mutateAsync(doc.id);
      toast.success("Document deleted");
    } catch {
      toast.error("Delete failed");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Knowledge Base"
        breadcrumbs={[{ label: "AI Platform" }, { label: "Knowledge Base" }]}
      />
      <p className="-mt-4 text-sm text-muted-foreground">
        Documents the AI assistant can cite when answering questions.
      </p>

      {/* Index status */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-6 py-4 text-sm">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-primary" />
            <span className="font-medium">Vector index:</span>
            <StatusBadge status={indexStatus?.pinecone?.status === "ok" ? "ready" : indexStatus?.pinecone?.status === "unconfigured" ? "pending" : "failed"} />
            {indexStatus?.pinecone?.vectors != null && (
              <span className="text-muted-foreground">{indexStatus.pinecone.vectors} vectors</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-medium">Embeddings:</span>
            <span className="text-muted-foreground">
              {indexStatus?.embeddings?.status === "ok"
                ? `${indexStatus.embeddings.provider}/${indexStatus.embeddings.model}`
                : "not configured"}
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isRefetching} className="ml-auto gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${isRefetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Add document */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base">Add Knowledge</CardTitle>
            <CardDescription>Text, URL or file upload (PDF, txt, md, csv, json)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-1 mb-3">
              {([["text","Text",Type],["url","URL",Link2],["file","File",Upload]] as const).map(([v,l,Icon]) => (
                <button key={v} onClick={() => setTab(v)} className={`flex-1 flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium ${tab===v?"bg-primary text-primary-foreground":"bg-muted text-muted-foreground hover:text-foreground"}`}>
                  <Icon className="h-3.5 w-3.5" />{l}
                </button>
              ))}
            </div>

            {tab === "text" && <div className="space-y-2 pt-1">
                <Input placeholder="Title" value={textForm.title} onChange={(e) => setTextForm({ ...textForm, title: e.target.value })} />
                <Input placeholder="Category (optional)" value={textForm.category} onChange={(e) => setTextForm({ ...textForm, category: e.target.value })} />
                <textarea
                  className="w-full min-h-[160px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Paste knowledge content…"
                  value={textForm.content}
                  onChange={(e) => setTextForm({ ...textForm, content: e.target.value })}
                />
                <Button size="sm" className="w-full" disabled={!textForm.title || !textForm.content || addText.isPending} onClick={submitText}>
                  {addText.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4 mr-1" />}
                  Index Document
                </Button>
            </div>}

            {tab === "url" && <div className="space-y-2 pt-1">
                <Input placeholder="Title (optional)" value={urlForm.title} onChange={(e) => setUrlForm({ ...urlForm, title: e.target.value })} />
                <Input placeholder="https://…" value={urlForm.url} onChange={(e) => setUrlForm({ ...urlForm, url: e.target.value })} />
                <Input placeholder="Category (optional)" value={urlForm.category} onChange={(e) => setUrlForm({ ...urlForm, category: e.target.value })} />
                <Button size="sm" className="w-full" disabled={!urlForm.url || addUrl.isPending} onClick={submitUrl}>
                  {addUrl.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4 mr-1" />}
                  Index URL
                </Button>
            </div>}

            {tab === "file" && <div className="space-y-2 pt-1">
                <Input placeholder="Title (optional)" value={fileTitle} onChange={(e) => setFileTitle(e.target.value)} />
                <Input
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.json"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                <p className="text-xs text-muted-foreground">Max ~3.5MB (JSON transport limit).</p>
                <Button size="sm" className="w-full" disabled={!file || upload.isPending} onClick={submitFile}>
                  {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />}
                  Upload & Index
                </Button>
            </div>}
          </CardContent>
        </Card>

        {/* Document list */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base">Indexed Documents</CardTitle>
              <CardDescription>{docs?.length ?? 0} documents</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            ) : (docs ?? []).length === 0 ? (
              <div className="text-center py-10 text-sm text-muted-foreground">
                <FileText className="h-8 w-8 mx-auto mb-2 opacity-40" />
                No documents yet. Add one to enable knowledge-base answers.
              </div>
            ) : (
              <div className="space-y-2">
                {(docs ?? []).map((doc) => (
                  <div key={doc.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{doc.title || doc.fileName || doc.sourceUrl}</p>
                      <p className="text-xs text-muted-foreground">
                        {doc.sourceType}
                        {doc.chunkCount > 0 && ` · ${doc.chunkCount} chunks`}
                        {doc.visibility === "public" && " · public"}
                        {doc.errorMessage && ` · ${doc.errorMessage.slice(0, 80)}`}
                      </p>
                    </div>
                    <StatusBadge status={doc.status} />
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => remove(doc)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
