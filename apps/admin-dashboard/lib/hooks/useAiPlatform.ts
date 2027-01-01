"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "@/lib/api-client";

// ─── Types ────────────────────────────────────────────────────────────

export interface AiConversation {
  id: string;
  title: string | null;
  messageCount: number;
  lastMessageAt: string | null;
  createdAt: string | null;
}

export interface ChatCitation {
  documentId: string;
  title: string | null;
  sourceType: string | null;
  score: number;
}

export interface ChatResponse {
  reply: string;
  provider?: string;
  conversationId?: string;
  citations?: ChatCitation[];
}

export interface KnowledgeDocument {
  id: string;
  title: string | null;
  sourceType: string;
  sourceUrl: string | null;
  fileName: string | null;
  mimeType: string | null;
  visibility: string;
  allowedRoles: string[];
  status: string;
  chunkCount: number;
  errorMessage: string | null;
  version: number;
  createdAt: string | null;
}

export interface UsageSummary {
  requests: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  failures: number;
  byModel: { provider: string; model: string; requests: number; tokens: number }[];
  days: number;
}

export interface ProviderStatus {
  chat: Record<string, { configured: boolean; prefix?: string }>;
  embeddings: { status: string; provider?: string; model?: string; dimensions?: number; error?: string };
  vectorStore: { status: string; index?: string; vectors?: number };
}

// ─── Conversations ────────────────────────────────────────────────────

export function useConversations() {
  return useQuery({
    queryKey: ["ai-platform", "conversations"],
    queryFn: async () => {
      const { data } = await apiClient.get<AiConversation[]>("/ai-platform/conversations");
      return data;
    },
  });
}

export function useConversationMessages(id?: string) {
  return useQuery({
    queryKey: ["ai-platform", "conversations", id, "messages"],
    enabled: !!id,
    queryFn: async () => {
      const { data } = await apiClient.get(`/ai-platform/conversations/${id}/messages`);
      return data as { role: string; content: string; createdAt: string }[];
    },
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/ai-platform/conversations/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-platform", "conversations"] }),
  });
}

// ─── Knowledge base ───────────────────────────────────────────────────

export function useKnowledgeDocuments(status?: string) {
  return useQuery({
    queryKey: ["ai-platform", "knowledge", status ?? "all"],
    queryFn: async () => {
      const { data } = await apiClient.get<KnowledgeDocument[]>("/ai-platform/knowledge", {
        params: status ? { status } : {},
      });
      return data;
    },
  });
}

export function useAddTextKnowledge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      title: string;
      content: string;
      visibility?: string;
      allowedRoles?: string[];
      category?: string;
    }) => {
      const { data } = await apiClient.post("/ai-platform/knowledge/text", payload);
      return data as KnowledgeDocument;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-platform", "knowledge"] }),
  });
}

export function useAddUrlKnowledge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      url: string;
      title?: string;
      visibility?: string;
      allowedRoles?: string[];
      category?: string;
    }) => {
      const { data } = await apiClient.post("/ai-platform/knowledge/url", payload);
      return data as KnowledgeDocument;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-platform", "knowledge"] }),
  });
}

export function useUploadKnowledge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      file: File;
      title?: string;
      visibility?: string;
      allowedRoles?: string[];
      category?: string;
    }) => {
      const buf = new Uint8Array(await payload.file.arrayBuffer());
      let binary = "";
      const CHUNK = 0x8000;
      for (let i = 0; i < buf.length; i += CHUNK) {
        binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
      }
      const contentBase64 = btoa(binary);
      const { data } = await apiClient.post("/ai-platform/knowledge/upload", {
        fileName: payload.file.name,
        mimeType: payload.file.type,
        contentBase64,
        title: payload.title,
        visibility: payload.visibility,
        allowedRoles: payload.allowedRoles,
        category: payload.category,
      });
      return data as KnowledgeDocument;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-platform", "knowledge"] }),
  });
}

export function useDeleteKnowledge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/ai-platform/knowledge/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-platform", "knowledge"] }),
  });
}

export function useKnowledgeIndexStatus() {
  return useQuery({
    queryKey: ["ai-platform", "knowledge", "index-status"],
    queryFn: async () => {
      const { data } = await apiClient.get("/ai-platform/knowledge/index/status");
      return data as { pinecone: any; embeddings: any };
    },
  });
}

// ─── Usage & providers ────────────────────────────────────────────────

export function useAiUsage(days = 30) {
  return useQuery({
    queryKey: ["ai-platform", "usage", days],
    queryFn: async () => {
      const { data } = await apiClient.get<UsageSummary>("/ai-platform/usage", {
        params: { days },
      });
      return data;
    },
  });
}

export function useAiProviders() {
  return useQuery({
    queryKey: ["ai-platform", "providers"],
    queryFn: async () => {
      const { data } = await apiClient.get<ProviderStatus>("/ai-platform/providers");
      return data;
    },
  });
}
