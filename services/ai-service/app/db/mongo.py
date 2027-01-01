"""MongoDB access for AI conversation documents.

Owns: full message bodies, agent run traces, flexible execution metadata.
Postgres keeps only the conversation index (id, title, counts, timestamps).
"""

from datetime import datetime, timezone
from typing import Any, Optional

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from ..config import settings

_client: Optional[AsyncIOMotorClient] = None
_db: Optional[AsyncIOMotorDatabase] = None

CONVERSATIONS = "ai_conversations"
MESSAGES = "ai_messages"
AGENT_RUNS = "ai_agent_runs"


async def get_db() -> AsyncIOMotorDatabase:
    global _client, _db
    if _db is None:
        if not settings.mongodb_url:
            raise RuntimeError("MONGODB_URL is not configured")
        _client = AsyncIOMotorClient(
            settings.mongodb_url,
            serverSelectionTimeoutMS=5000,
            maxPoolSize=10,
        )
        _db = _client.get_default_database()
        await ensure_indexes()
    return _db


async def close() -> None:
    global _client, _db
    if _client is not None:
        _client.close()
    _client = None
    _db = None


async def ensure_indexes() -> None:
    db = await get_db()
    await db[CONVERSATIONS].create_index(
        [("organizationId", 1), ("userId", 1), ("lastMessageAt", -1)]
    )
    await db[MESSAGES].create_index(
        [("conversationId", 1), ("createdAt", 1)], unique=False
    )
    # TTL: raw agent-run traces expire after 30 days
    await db[AGENT_RUNS].create_index("createdAt", expireAfterSeconds=60 * 60 * 24 * 30)


# --------------------------------------------------------------------------- #
# Conversations (document mirror of the Postgres index row)
# --------------------------------------------------------------------------- #

async def create_conversation(
    conversation_id: str,
    organization_id: str,
    user_id: str,
    title: Optional[str] = None,
) -> dict[str, Any]:
    db = await get_db()
    now = datetime.now(timezone.utc)
    doc = {
        "_id": conversation_id,
        "organizationId": organization_id,
        "userId": user_id,
        "title": title,
        "messageCount": 0,
        "lastMessageAt": now,
        "createdAt": now,
        "updatedAt": now,
    }
    await db[CONVERSATIONS].replace_one({"_id": conversation_id}, doc, upsert=True)
    return doc


async def append_message(
    conversation_id: str,
    organization_id: str,
    user_id: str,
    role: str,
    content: str,
    metadata: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Append a message and bump the conversation counters atomically."""
    db = await get_db()
    now = datetime.now(timezone.utc)
    msg = {
        "conversationId": conversation_id,
        "organizationId": organization_id,
        "userId": user_id,
        "role": role,
        "content": content,
        "metadata": metadata or {},
        "createdAt": now,
    }
    await db[MESSAGES].insert_one(msg)
    msg["_id"] = str(msg.pop("_id"))
    await db[CONVERSATIONS].update_one(
        {"_id": conversation_id},
        {
            "$inc": {"messageCount": 1},
            "$set": {"lastMessageAt": now, "updatedAt": now},
            "$setOnInsert": {
                "organizationId": organization_id,
                "userId": user_id,
                "createdAt": now,
            },
        },
        upsert=True,
    )
    return msg


async def get_messages(
    conversation_id: str, organization_id: str, user_id: str, limit: int = 100
) -> list[dict[str, Any]]:
    db = await get_db()
    cursor = (
        db[MESSAGES]
        .find(
            {
                "conversationId": conversation_id,
                "organizationId": organization_id,
                "userId": user_id,
            }
        )
        .sort("createdAt", 1)
        .limit(limit)
    )
    out = []
    async for doc in cursor:
        doc["_id"] = str(doc["_id"])
        out.append(doc)
    return out


async def get_conversation(
    conversation_id: str, organization_id: str, user_id: str
) -> Optional[dict[str, Any]]:
    db = await get_db()
    doc = await db[CONVERSATIONS].find_one(
        {
            "_id": conversation_id,
            "organizationId": organization_id,
            "userId": user_id,
        }
    )
    if doc:
        doc["_id"] = str(doc["_id"])
    return doc


async def delete_conversation(
    conversation_id: str, organization_id: str, user_id: str
) -> bool:
    """Delete a conversation and all of its messages (tenant + owner scoped)."""
    db = await get_db()
    res = await db[CONVERSATIONS].delete_one(
        {
            "_id": conversation_id,
            "organizationId": organization_id,
            "userId": user_id,
        }
    )
    if res.deleted_count:
        await db[MESSAGES].delete_many(
            {
                "conversationId": conversation_id,
                "organizationId": organization_id,
                "userId": user_id,
            }
        )
    return res.deleted_count > 0


async def search_conversations(
    organization_id: str, user_id: str, query: str, limit: int = 20
) -> list[dict[str, Any]]:
    db = await get_db()
    cursor = (
        db[MESSAGES]
        .find(
            {
                "organizationId": organization_id,
                "userId": user_id,
                "content": {"$regex": query, "$options": "i"},
            }
        )
        .sort("createdAt", -1)
        .limit(limit)
    )
    out = []
    async for doc in cursor:
        doc["_id"] = str(doc["_id"])
        out.append(doc)
    return out


async def record_agent_run(run: dict[str, Any]) -> None:
    db = await get_db()
    run = dict(run)
    run["createdAt"] = datetime.now(timezone.utc)
    await db[AGENT_RUNS].insert_one(run)


async def ping() -> float:
    db = await get_db()
    await db.command("ping")
    return 1
