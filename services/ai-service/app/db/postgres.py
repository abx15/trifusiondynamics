"""PostgreSQL access for AI metadata (ai schema).

Owns: AI conversation index records, knowledge document registry,
usage/token logs, provider health snapshots. Never stores message bodies —
those live in MongoDB.
"""

import json
from typing import Any, Optional

import asyncpg

from ..config import settings

_pool: Optional[asyncpg.Pool] = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        if not settings.database_url:
            raise RuntimeError("DATABASE_URL is not configured")
        _pool = await asyncpg.create_pool(
            settings.database_url,
            min_size=1,
            max_size=5,
            command_timeout=30,
        )
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


# --------------------------------------------------------------------------- #
# AI usage events (ai."AiUsageEvent")
# --------------------------------------------------------------------------- #

async def log_usage(event: dict[str, Any]) -> None:
    pool = await get_pool()
    await pool.execute(
        """
        INSERT INTO ai."AiUsageEvent"
            (id, "organizationId", "userId", feature, provider, model,
             prompt_tokens, completion_tokens, total_tokens, latency_ms,
             status, "errorMessage", "conversationId", metadata, "createdAt")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb, now())
        """,
        event.get("id"),
        event.get("organizationId"),
        event.get("userId"),
        event.get("feature", "chat"),
        event.get("provider"),
        event.get("model"),
        event.get("promptTokens"),
        event.get("completionTokens"),
        event.get("totalTokens"),
        event.get("latencyMs"),
        event.get("status", "success"),
        event.get("errorMessage"),
        event.get("conversationId"),
        json.dumps(event.get("metadata") or {}),
    )


async def usage_summary(organization_id: str, days: int = 30) -> dict[str, Any]:
    pool = await get_pool()
    row = await pool.fetchrow(
        """
        SELECT COUNT(*) AS requests,
               COALESCE(SUM(total_tokens), 0) AS total_tokens,
               COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
               COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
               COUNT(*) FILTER (WHERE status <> 'success') AS failures
        FROM ai."AiUsageEvent"
        WHERE "organizationId" = $1
          AND "createdAt" > now() - ($2 || ' days')::interval
        """,
        organization_id,
        str(days),
    )
    by_model = await pool.fetch(
        """
        SELECT provider, model, COUNT(*) AS requests,
               COALESCE(SUM(total_tokens), 0) AS tokens
        FROM ai."AiUsageEvent"
        WHERE "organizationId" = $1
          AND "createdAt" > now() - ($2 || ' days')::interval
        GROUP BY provider, model ORDER BY requests DESC
        """,
        organization_id,
        str(days),
    )
    return {
        "requests": row["requests"],
        "totalTokens": row["total_tokens"],
        "promptTokens": row["prompt_tokens"],
        "completionTokens": row["completion_tokens"],
        "failures": row["failures"],
        "byModel": [dict(r) for r in by_model],
        "days": days,
    }


# --------------------------------------------------------------------------- #
# Knowledge document registry (ai."AiKnowledgeDocument")
# --------------------------------------------------------------------------- #

async def create_knowledge_document(doc: dict[str, Any]) -> dict[str, Any]:
    pool = await get_pool()
    row = await pool.fetchrow(
        """
        INSERT INTO ai."AiKnowledgeDocument"
            (id, "organizationId", title, "sourceType", "sourceUrl",
             "fileName", "mimeType", "visibility", "allowedRoles",
             status, "chunkCount", "errorMessage", "createdById",
             "version", metadata, "createdAt", "updatedAt")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb, now(), now())
        RETURNING *
        """,
        doc.get("id"), doc["organizationId"], doc.get("title"),
        doc.get("sourceType", "text"), doc.get("sourceUrl"),
        doc.get("fileName"), doc.get("mimeType"),
        doc.get("visibility", "internal"), json.dumps(doc.get("allowedRoles") or []),
        doc.get("status", "pending"), doc.get("chunkCount", 0),
        doc.get("errorMessage"), doc.get("createdById"),
        doc.get("version", 1), json.dumps(doc.get("metadata") or {}),
    )
    return dict(row)


async def get_knowledge_document(doc_id: str, organization_id: str) -> Optional[dict[str, Any]]:
    pool = await get_pool()
    row = await pool.fetchrow(
        'SELECT * FROM ai."AiKnowledgeDocument" WHERE id = $1 AND "organizationId" = $2',
        doc_id, organization_id,
    )
    return dict(row) if row else None


async def list_knowledge_documents(
    organization_id: str, status: Optional[str] = None, limit: int = 100
) -> list[dict[str, Any]]:
    pool = await get_pool()
    if status:
        rows = await pool.fetch(
            'SELECT * FROM ai."AiKnowledgeDocument" WHERE "organizationId" = $1 AND status = $2 ORDER BY "createdAt" DESC LIMIT $3',
            organization_id, status, limit,
        )
    else:
        rows = await pool.fetch(
            'SELECT * FROM ai."AiKnowledgeDocument" WHERE "organizationId" = $1 ORDER BY "createdAt" DESC LIMIT $2',
            organization_id, limit,
        )
    return [dict(r) for r in rows]


async def update_knowledge_document(
    doc_id: str, organization_id: str, fields: dict[str, Any]
) -> Optional[dict[str, Any]]:
    pool = await get_pool()
    sets, args = [], []
    mapping = {
        "title": "title", "status": "status", "chunkCount": "chunkCount",
        "errorMessage": "errorMessage", "visibility": "visibility",
        "version": '"version"',
    }
    i = 1
    for key, col in mapping.items():
        if key in fields:
            sets.append(f'{col} = ${i}')
            args.append(fields[key])
            i += 1
    if "allowedRoles" in fields:
        sets.append(f'"allowedRoles" = ${i}::jsonb')
        args.append(json.dumps(fields["allowedRoles"]))
        i += 1
    if not sets:
        return await get_knowledge_document(doc_id, organization_id)
    sets.append('"updatedAt" = now()')
    args += [doc_id, organization_id]
    row = await pool.fetchrow(
        f'UPDATE ai."AiKnowledgeDocument" SET {", ".join(sets)} '
        f'WHERE id = ${i} AND "organizationId" = ${i+1} RETURNING *',
        *args,
    )
    return dict(row) if row else None


async def delete_knowledge_document(doc_id: str, organization_id: str) -> bool:
    pool = await get_pool()
    res = await pool.execute(
        'DELETE FROM ai."AiKnowledgeDocument" WHERE id = $1 AND "organizationId" = $2',
        doc_id, organization_id,
    )
    return res.endswith("1")


# --------------------------------------------------------------------------- #
# Conversation metadata index (ai."AiConversation") — bodies live in Mongo
# --------------------------------------------------------------------------- #

async def upsert_conversation(conv: dict[str, Any]) -> None:
    pool = await get_pool()
    await pool.execute(
        """
        INSERT INTO ai."AiConversation"
            (id, "organizationId", "userId", title, "messageCount",
             "lastMessageAt", "createdAt", "updatedAt")
        VALUES ($1,$2,$3,$4,$5,$6, now(), now())
        ON CONFLICT (id) DO UPDATE SET
            title = COALESCE(EXCLUDED.title, ai."AiConversation".title),
            "messageCount" = EXCLUDED."messageCount",
            "lastMessageAt" = EXCLUDED."lastMessageAt",
            "updatedAt" = now()
        """,
        conv["id"], conv["organizationId"], conv["userId"],
        conv.get("title"), conv.get("messageCount", 0), conv.get("lastMessageAt"),
    )


async def list_conversations(organization_id: str, user_id: str, limit: int = 50) -> list[dict[str, Any]]:
    pool = await get_pool()
    rows = await pool.fetch(
        """
        SELECT * FROM ai."AiConversation"
        WHERE "organizationId" = $1 AND "userId" = $2
        ORDER BY "lastMessageAt" DESC NULLS LAST LIMIT $3
        """,
        organization_id, user_id, limit,
    )
    return [dict(r) for r in rows]


async def delete_conversation_record(conversation_id: str, organization_id: str, user_id: str) -> bool:
    pool = await get_pool()
    res = await pool.execute(
        'DELETE FROM ai."AiConversation" WHERE id = $1 AND "organizationId" = $2 AND "userId" = $3',
        conversation_id, organization_id, user_id,
    )
    return res.endswith("1")


async def ping() -> float:
    pool = await get_pool()
    return await pool.fetchval("SELECT 1")
