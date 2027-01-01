"""Knowledge base management API (admin-facing, proxied by NestJS).

Documents are registered in Postgres (ai."AiKnowledgeDocument"), chunked,
embedded and indexed into Pinecone under the org namespace. Callers must hold
ai:write (mutations) or ai:read (listing) — enforced by the NestJS gateway.
"""

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from ..db import postgres
from ..dependencies import verify_internal_secret, caller_context, CallerContext
from ..services import knowledge, vector_store, embeddings

router = APIRouter(
    prefix="/internal/knowledge", tags=["knowledge"],
    dependencies=[Depends(verify_internal_secret)],
)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024


class KnowledgeDocOut(BaseModel):
    id: str
    title: Optional[str]
    sourceType: str
    sourceUrl: Optional[str]
    fileName: Optional[str]
    mimeType: Optional[str]
    visibility: str
    allowedRoles: list
    status: str
    chunkCount: int
    errorMessage: Optional[str]
    version: int
    createdAt: Optional[str]


def _out(row: dict) -> KnowledgeDocOut:
    return KnowledgeDocOut(
        id=row["id"],
        title=row.get("title"),
        sourceType=row.get("sourceType"),
        sourceUrl=row.get("sourceUrl"),
        fileName=row.get("fileName"),
        mimeType=row.get("mimeType"),
        visibility=row.get("visibility", "internal"),
        allowedRoles=row.get("allowedRoles") or [],
        status=row.get("status"),
        chunkCount=row.get("chunkCount", 0),
        errorMessage=row.get("errorMessage"),
        version=row.get("version", 1),
        createdAt=str(row.get("createdAt")) if row.get("createdAt") else None,
    )


@router.get("", response_model=list[KnowledgeDocOut])
async def list_documents(
    ctx: CallerContext = Depends(caller_context),
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=100, le=200),
):
    rows = await postgres.list_knowledge_documents(ctx.organization_id, status, limit)
    return [_out(r) for r in rows]


@router.post("/text", response_model=KnowledgeDocOut, status_code=201)
async def add_text_document(
    body: dict,
    ctx: CallerContext = Depends(caller_context),
):
    title = (body.get("title") or "").strip()
    text = (body.get("content") or "").strip()
    if not title or not text:
        raise HTTPException(400, "title and content are required")
    if len(text) > knowledge.MAX_INGEST_CHARS:
        raise HTTPException(413, "content exceeds maximum size")
    doc = await knowledge.ingest_document(
        ctx.organization_id,
        ctx.user_id,
        title=title,
        source_type="text",
        content=text.encode("utf-8"),
        mime_type="text/plain",
        visibility=body.get("visibility", "internal"),
        allowed_roles=body.get("allowedRoles"),
        category=body.get("category"),
    )
    return _out(doc)


@router.post("/url", response_model=KnowledgeDocOut, status_code=201)
async def add_url_document(
    body: dict,
    ctx: CallerContext = Depends(caller_context),
):
    url = (body.get("url") or "").strip()
    title = (body.get("title") or url).strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "A valid http(s) URL is required")
    doc = await knowledge.ingest_document(
        ctx.organization_id,
        ctx.user_id,
        title=title,
        source_type="url",
        content=b"",
        source_url=url,
        mime_type="text/html",
        visibility=body.get("visibility", "internal"),
        allowed_roles=body.get("allowedRoles"),
        category=body.get("category"),
    )
    return _out(doc)


@router.post("/upload", response_model=KnowledgeDocOut, status_code=201)
async def upload_document(
    ctx: CallerContext = Depends(caller_context),
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    visibility: str = Form(default="internal"),
    allowedRoles: Optional[str] = Form(default=None),
    category: Optional[str] = Form(default=None),
):
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File exceeds 10MB limit")
    if not content:
        raise HTTPException(400, "Empty file")
    roles = [r.strip() for r in (allowedRoles or "").split(",") if r.strip()]
    doc = await knowledge.ingest_document(
        ctx.organization_id,
        ctx.user_id,
        title=(title or file.filename or "Untitled").strip(),
        source_type="file",
        content=content,
        file_name=file.filename,
        mime_type=file.content_type,
        visibility=visibility,
        allowed_roles=roles or None,
        category=category,
    )
    return _out(doc)


@router.delete("/{document_id}", status_code=204)
async def delete_document(document_id: str, ctx: CallerContext = Depends(caller_context)):
    ok = await knowledge.delete_document(document_id, ctx.organization_id)
    if not ok:
        raise HTTPException(404, "Document not found")


@router.get("/index/status")
async def index_status(ctx: CallerContext = Depends(caller_context)):
    """Vector index + embedding provider health (no secrets exposed)."""
    return {
        "pinecone": vector_store.health(),
        "embeddings": _embedding_status(),
    }


def _embedding_status() -> dict:
    try:
        info = embeddings.active_embedding_info()
        return {"status": "ok", **info}
    except Exception as exc:  # noqa: BLE001
        return {"status": "unconfigured", "error": str(exc)}
