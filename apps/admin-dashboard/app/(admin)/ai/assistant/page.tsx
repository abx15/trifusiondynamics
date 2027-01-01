"use client";

import * as React from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { toast } from "@/lib/toast";
import {
  Loader2,
  Send,
  Bot,
  User,
  Trash2,
  Plus,
  MessageSquare,
  ExternalLink,
} from "lucide-react";
import {
  useConversations,
  useConversationMessages,
  useDeleteConversation,
  type ChatCitation,
} from "@/lib/hooks";

interface Message {
  role: "user" | "assistant";
  content: string;
  citations?: ChatCitation[];
  provider?: string;
}

const WELCOME: Message = {
  role: "assistant",
  content:
    "Hello! I am the AgencyOS Assistant. Ask me about company policies, projects, tickets, documentation — I'll answer from our approved knowledge base and clearly tell you when something isn't documented.",
};

export default function AiAssistantPage() {
  const [messages, setMessages] = React.useState<Message[]>([WELCOME]);
  const [input, setInput] = React.useState("");
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [activeConvId, setActiveConvId] = React.useState<string | null>(null);
  const qc = useQueryClient();

  const { data: conversations } = useConversations();
  const deleteConv = useDeleteConversation();
  const { data: historyMessages } = useConversationMessages(activeConvId ?? undefined);

  // Load an existing conversation's messages into the chat panel
  React.useEffect(() => {
    if (!activeConvId || !historyMessages) return;
    setMessages([
      WELCOME,
      ...historyMessages.map((m) => ({
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: m.content,
      })),
    ]);
    const conv = conversations?.find((c) => c.id === activeConvId);
    setConversationId(activeConvId);
    setMessages((prev) => prev); // noop keep
    void conv;
  }, [activeConvId, historyMessages, conversations]);

  const chatMutation = useMutation({
    mutationFn: async (payload: {
      message: string;
      conversationHistory: { role: string; content: string }[];
      conversationId?: string;
    }) => {
      const { data } = await apiClient.post("/ai/chat", payload);
      return data as {
        reply: string;
        provider?: string;
        conversationId?: string;
        citations?: ChatCitation[];
      };
    },
    onSuccess: (data) => {
      if (data.conversationId) {
        setConversationId(data.conversationId);
        qc.invalidateQueries({ queryKey: ["ai-platform", "conversations"] });
      }
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.reply,
          citations: data.citations,
          provider: data.provider,
        },
      ]);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to communicate with assistant.");
    },
  });

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || chatMutation.isPending) return;

    const userMessage: Message = { role: "user", content: input };
    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setInput("");

    chatMutation.mutate({
      message: input,
      conversationHistory: updatedMessages
        .filter((m) => m.role !== "assistant" || m.content !== WELCOME.content)
        .map((m) => ({ role: m.role, content: m.content })),
      conversationId: conversationId ?? undefined,
    });
  };

  const handleNewChat = () => {
    setMessages([WELCOME]);
    setConversationId(null);
    setActiveConvId(null);
  };

  const handleSelectConversation = (id: string) => {
    setActiveConvId(id);
    setConversationId(id);
  };

  const handleDeleteConversation = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteConv.mutate(id, {
      onSuccess: () => {
        if (activeConvId === id) handleNewChat();
        toast.success("Conversation deleted");
      },
    });
  };

  return (
    <div className="flex flex-col gap-6 h-[80vh]">
      <div className="flex items-center justify-between">
        <PageHeader
          title="AI Assistant"
          breadcrumbs={[{ label: "AI Platform" }, { label: "Assistant" }]}
        />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleNewChat} className="gap-1.5 h-8">
            <Plus className="h-4 w-4" />
            New Chat
          </Button>
          <Button variant="outline" size="sm" onClick={handleNewChat} className="gap-1.5 h-8">
            <Trash2 className="h-4 w-4" />
            Clear
          </Button>
        </div>
      </div>

      <div className="flex gap-4 flex-1 min-h-0">
        {/* Conversation history sidebar */}
        <Card className="hidden md:flex w-64 shrink-0 flex-col bg-white dark:bg-zinc-900 border border-border overflow-hidden">
          <div className="border-b border-border px-3 py-2.5 text-xs font-semibold text-muted-foreground">
            Conversations
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {(conversations ?? []).length === 0 && (
              <p className="px-2 py-4 text-xs text-muted-foreground text-center">
                No saved conversations yet.
              </p>
            )}
            {(conversations ?? []).map((c) => (
              <button
                key={c.id}
                onClick={() => handleSelectConversation(c.id)}
                className={`group w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                  activeConvId === c.id
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-muted text-foreground"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                <span className="flex-1 truncate">{c.title || "Untitled"}</span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => handleDeleteConversation(c.id, e)}
                  className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                  aria-label="Delete conversation"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        </Card>

        {/* Chat panel */}
        <Card className="flex-1 flex flex-col overflow-hidden relative bg-white dark:bg-zinc-900 border border-border shadow-md">
          <div className="absolute top-0 left-0 w-full h-1 bg-primary" />

          <CardContent className="flex-1 overflow-y-auto p-6 space-y-4">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex items-start gap-3 max-w-[85%] text-xs ${
                  m.role === "user" ? "ml-auto flex-row-reverse" : "mr-auto"
                }`}
              >
                <div
                  className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 shadow-xs border ${
                    m.role === "user"
                      ? "bg-primary border-primary text-primary-foreground font-sans font-bold"
                      : "bg-slate-100 border-border text-slate-500"
                  }`}
                >
                  {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                </div>

                <div
                  className={`p-3.5 rounded-2xl leading-relaxed ${
                    m.role === "user"
                      ? "bg-primary text-primary-foreground rounded-tr-none"
                      : "bg-slate-50 dark:bg-zinc-800/40 text-foreground border border-border rounded-tl-none"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.content}</p>

                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-border/60 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Sources
                      </p>
                      {m.citations.map((c, i) => (
                        <div key={i} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <ExternalLink className="h-3 w-3" />
                          <span className="truncate">
                            [{i + 1}] {c.title || c.documentId}
                          </span>
                          <span className="opacity-60">({Math.round(c.score * 100)}%)</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {m.provider && (
                    <p className="mt-1.5 text-[10px] text-muted-foreground/70">
                      via {m.provider}
                    </p>
                  )}
                </div>
              </div>
            ))}

            {chatMutation.isPending && (
              <div className="flex items-start gap-3 max-w-[85%] text-xs mr-auto">
                <div className="h-8 w-8 rounded-full bg-slate-100 border border-border text-slate-500 flex items-center justify-center shrink-0">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800/40 text-slate-400 border border-border rounded-tl-none flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <span>Thinking…</span>
                </div>
              </div>
            )}
          </CardContent>

          <div className="border-t border-border p-4 bg-card">
            <form onSubmit={handleSendMessage} className="flex gap-2">
              <Input
                type="text"
                placeholder="Ask about policies, projects, tickets, documentation…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className="flex-1 text-xs"
                disabled={chatMutation.isPending}
              />
              <Button type="submit" disabled={chatMutation.isPending || !input.trim()} size="sm" className="gap-1.5">
                <Send className="h-3.5 w-3.5" />
                Send
              </Button>
            </form>
          </div>
        </Card>
      </div>
    </div>
  );
}
