"""Conversation persistence API.

Postgres holds the conversation index; MongoDB holds message bodies.
All queries are scoped by (organizationId, userId) — callers get 404 rather
than leaking existence of other users' conversations.
"""

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..db import mongo, postgres
from ..dependencies import verify_internal_secret, caller_context, CallerContext

router = APIRouter(
    prefix="/internal/conversations", tags=["conversations"],
    dependencies=[Depends(verify_internal_secret)],
)


class ConversationCreate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)


class ConversationOut(BaseModel):
    id: str
    title: Optional[str]
    messageCount: int
    lastMessageAt: Optional[datetime]
    createdAt: Optional[datetime]


def _to_out(row: dict) -> ConversationOut:
    return ConversationOut(
        id=row.get("id") or row.get("_id"),
        title=row.get("title"),
        messageCount=row.get("messageCount", 0),
        lastMessageAt=row.get("lastMessageAt"),
        createdAt=row.get("createdAt"),
    )


@router.post("", response_model=ConversationOut, status_code=201)
async def create_conversation(body: ConversationCreate, ctx: CallerContext = Depends(caller_context)):
    cid = str(uuid.uuid4())
    doc = await mongo.create_conversation(cid, ctx.organization_id, ctx.user_id, body.title)
    await postgres.upsert_conversation(
        {
            "id": cid,
            "organizationId": ctx.organization_id,
            "userId": ctx.user_id,
            "title": body.title,
            "messageCount": 0,
            "lastMessageAt": doc["lastMessageAt"],
        }
    )
    return _to_out(doc)


@router.get("", response_model=list[ConversationOut])
async def list_conversations(
    ctx: CallerContext = Depends(caller_context),
    limit: int = Query(default=50, le=100),
):
    rows = await postgres.list_conversations(ctx.organization_id, ctx.user_id, limit)
    return [_to_out(r) for r in rows]


@router.get("/search", response_model=list[dict])
async def search_messages(
    q: str = Query(min_length=2, max_length=200),
    ctx: CallerContext = Depends(caller_context),
    limit: int = Query(default=20, le=50),
):
    return await mongo.search_conversations(
        ctx.organization_id, ctx.user_id, q, limit
    )


@router.get("/{conversation_id}/messages", response_model=list[dict])
async def get_messages(
    conversation_id: str,
    ctx: CallerContext = Depends(caller_context),
    limit: int = Query(default=100, le=200),
):
    conv = await mongo.get_conversation(conversation_id, ctx.organization_id, ctx.user_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return await mongo.get_messages(
        conversation_id, ctx.organization_id, ctx.user_id, limit
    )


@router.delete("/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str, ctx: CallerContext = Depends(caller_context)):
    deleted = await mongo.delete_conversation(
        conversation_id, ctx.organization_id, ctx.user_id
    )
    if deleted:
        await postgres.delete_conversation_record(
            conversation_id, ctx.organization_id, ctx.user_id
        )
    if not deleted:
        raise HTTPException(status_code=404, detail="Conversation not found")
