"""AgencyOS assistant — the company AI chatbot endpoint.

Flow: authenticate (internal secret) → normalize history → permission-aware
RAG retrieval → LLM with grounded context → persist conversation (Mongo) +
index (Postgres) + usage event (Postgres) → respond with citations.
"""

import time
import uuid
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..config import settings
from ..db import mongo, postgres
from ..dependencies import verify_internal_secret, caller_context, CallerContext
from ..services.llm_client import llm_client
from ..services.agent import build_messages, RAG_SYSTEM_ADDENDUM
from ..services import knowledge

router = APIRouter(prefix="/internal/chat", tags=["chat"], dependencies=[Depends(verify_internal_secret)])


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    conversationHistory: List[Any] = []
    conversationId: Optional[str] = None
    userContext: Optional[dict] = None
    systemPrompt: Optional[str] = None
    # When true, attempt knowledge-base retrieval and attach citations.
    useKnowledgeBase: bool = True


class Citation(BaseModel):
    documentId: str
    title: Optional[str]
    sourceType: Optional[str]
    score: float


class ChatResponse(BaseModel):
    reply: str
    provider: Optional[str] = None
    conversationId: Optional[str] = None
    citations: List[Citation] = []


@router.post("", response_model=ChatResponse)
async def chat(req: ChatRequest, ctx: CallerContext = Depends(caller_context)):
    started = time.monotonic()
    conversation_id = req.conversationId or str(uuid.uuid4())

    try:
        # 1-2. Permission-aware retrieval (tenant namespace + role ACL)
        citations: list[dict[str, Any]] = []
        rag_context = ""
        if req.useKnowledgeBase:
            try:
                hits = await knowledge.retrieve_context(
                    ctx.organization_id, req.message, ctx.roles
                )
                citations = hits
                if hits:
                    parts = []
                    for i, h in enumerate(hits, 1):
                        parts.append(
                            f"[{i}] {h.get('title') or 'Document'} "
                            f"(source: {h.get('sourceType')}, score {h.get('score')}):\n"
                            f"{h.get('text', '')[:1500]}"
                        )
                    rag_context = "\n\n".join(parts)
            except Exception:
                # Retrieval failure must not break chat — degrade to no-RAG.
                pass

        # 3. Build messages + grounded system prompt
        history, system = build_messages(
            req.message, req.conversationHistory, req.systemPrompt, req.userContext
        )
        if rag_context:
            system = (system or "") + RAG_SYSTEM_ADDENDUM.format(context=rag_context)

        # 4. Call LLM
        result = await llm_client.chat(req.message, history, system)

        # 5. Persist: Mongo messages + Postgres index + usage event
        latency_ms = int((time.monotonic() - started) * 1000)
        try:
            await mongo.append_message(
                conversation_id, ctx.organization_id, ctx.user_id, "user", req.message
            )
            await mongo.append_message(
                conversation_id,
                ctx.organization_id,
                ctx.user_id,
                "assistant",
                result["reply"],
                {"provider": result.get("provider"), "citations": len(citations)},
            )
            await postgres.upsert_conversation(
                {
                    "id": conversation_id,
                    "organizationId": ctx.organization_id,
                    "userId": ctx.user_id,
                    "title": req.message[:80],
                    "messageCount": 2,
                    "lastMessageAt": None,
                }
            )
        except Exception:
            pass  # persistence is best-effort; never fail the chat response

        await _log_usage(ctx, result, latency_ms, "success", conversation_id)

        return ChatResponse(
            reply=result["reply"],
            provider=result.get("provider"),
            conversationId=conversation_id,
            citations=[Citation(**c) for c in citations],
        )
    except RuntimeError as exc:
        await _log_usage(ctx, {}, int((time.monotonic() - started) * 1000), "error", conversation_id, str(exc)[:500])
        status = 503 if "No LLM provider" in str(exc) else 502
        raise HTTPException(status_code=status, detail="AI assistant is unavailable right now.")
    except HTTPException:
        raise
    except Exception:
        import logging

        logging.getLogger(__name__).exception("Chat request failed")
        raise HTTPException(status_code=500, detail="Internal server error")


async def _log_usage(ctx: CallerContext, result: dict, latency_ms: int, status: str, conversation_id: str, error: Optional[str] = None) -> None:
    try:
        await postgres.log_usage(
            {
                "id": str(uuid.uuid4()),
                "organizationId": ctx.organization_id,
                "userId": ctx.user_id,
                "feature": "chat",
                "provider": result.get("provider"),
                "model": None,
                "promptTokens": None,
                "completionTokens": None,
                "totalTokens": None,
                "latencyMs": latency_ms,
                "status": status,
                "errorMessage": error,
                "conversationId": conversation_id,
                "metadata": {"roles": ctx.roles},
            }
        )
    except Exception:
        pass
