"""Knowledge base ingestion + retrieval (RAG).

Pipeline: source → extract text → chunk → embed → Pinecone upsert →
Postgres registry update. Retrieval is permission-aware: Pinecone namespace
isolates tenants, and metadata filters (visibility/allowedRoles) restrict
documents per caller role. Postgres remains the source of truth for which
documents exist and who may see them.
"""

import re
import uuid
from typing import Any, Optional

from ..config import settings
from ..db import postgres, mongo
from . import embeddings, vector_store

CHUNK_SIZE = 1200
CHUNK_OVERLAP = 150
MAX_INGEST_CHARS = 500_000
ALLOWED_MIME = {
    "text/plain", "text/markdown", "text/csv", "application/json",
    "application/pdf",
}


# --------------------------------------------------------------------------- #
# Text extraction
# --------------------------------------------------------------------------- #

def extract_text(source_type: str, content: bytes, file_name: Optional[str], source_url: Optional[str]) -> str:
    if source_type == "url" and source_url:
        import httpx
        from bs4 import BeautifulSoup

        with httpx.Client(timeout=20, follow_redirects=True) as client:
            resp = client.get(source_url, headers={"User-Agent": "AgencyOS-KB/1.0"})
            resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")
        for tag in soup(["script", "style", "noscript"]):
            tag.decompose()
        return soup.get_text("\n", strip=True)[:MAX_INGEST_CHARS]

    if source_type == "file" or file_name:
        name = (file_name or "").lower()
        if name.endswith(".pdf") or content[:5] == b"%PDF-":
            from pypdf import PdfReader
            import io

            reader = PdfReader(io.BytesIO(content))
            parts = []
            for page in reader.pages[:200]:
                parts.append(page.extract_text() or "")
            return "\n".join(parts)[:MAX_INGEST_CHARS]
        # Plain text / markdown / csv / json
        return content.decode("utf-8", errors="replace")[:MAX_INGEST_CHARS]

    # source_type == "text"
    return content.decode("utf-8", errors="replace")[:MAX_INGEST_CHARS]


# --------------------------------------------------------------------------- #
# Chunking
# --------------------------------------------------------------------------- #

def chunk_text(text: str) -> list[str]:
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        return []
    # Split on paragraph boundaries first, then hard-split oversized blocks.
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    chunks: list[str] = []
    current = ""
    for para in paragraphs:
        if len(current) + len(para) + 2 <= CHUNK_SIZE:
            current = f"{current}\n\n{para}" if current else para
            continue
        if current:
            chunks.append(current)
        # Para itself may exceed chunk size — hard split with overlap
        while len(para) > CHUNK_SIZE:
            chunks.append(para[:CHUNK_SIZE])
            para = para[CHUNK_SIZE - CHUNK_OVERLAP :]
        current = para
    if current:
        chunks.append(current)
    return chunks


# --------------------------------------------------------------------------- #
# Ingestion
# --------------------------------------------------------------------------- #

async def ingest_document(
    organization_id: str,
    user_id: str,
    *,
    title: str,
    source_type: str,
    content: bytes,
    file_name: Optional[str] = None,
    mime_type: Optional[str] = None,
    source_url: Optional[str] = None,
    visibility: str = "internal",
    allowed_roles: Optional[list[str]] = None,
    category: Optional[str] = None,
) -> dict[str, Any]:
    """Full ingestion pipeline. Returns the registry document."""
    doc_id = str(uuid.uuid4())
    version = 1

    # 1. Registry row first (status=pending) so failures are visible
    doc = await postgres.create_knowledge_document(
        {
            "id": doc_id,
            "organizationId": organization_id,
            "title": title,
            "sourceType": source_type,
            "sourceUrl": source_url,
            "fileName": file_name,
            "mimeType": mime_type,
            "visibility": visibility,
            "allowedRoles": allowed_roles or [],
            "status": "processing",
            "createdById": user_id,
            "version": version,
            "metadata": {"category": category} if category else {},
        }
    )

    try:
        # 2-3. Extract + chunk
        text = extract_text(source_type, content, file_name, source_url)
        chunks = chunk_text(text)
        if not chunks:
            raise ValueError("No extractable text content")

        # 4-5. Embed
        vectors, emb_info = embeddings.embed_texts(chunks)

        # 6-7. Upsert to Pinecone with ACL metadata
        payload = []
        for i, (chunk, vector) in enumerate(zip(chunks, vectors)):
            payload.append(
                {
                    "id": f"{doc_id}_v{version}_{i}",
                    "vector": vector,
                    "metadata": {
                        "title": title,
                        "sourceType": source_type,
                        "chunkIndex": i,
                        "visibility": visibility,
                        "allowedRoles": allowed_roles or [],
                        "category": category or "",
                        "embeddingModel": emb_info["model"],
                        # Chunk text is stored in vector metadata (Pinecone
                        # limit ~40KB) so retrieval needs no second lookup.
                        "text": chunk[:4000],
                    },
                }
            )
        vector_store.upsert_chunks(organization_id, doc_id, version, payload)

        # 8. Mark ready
        updated = await postgres.update_knowledge_document(
            doc_id,
            organization_id,
            {
                "status": "ready",
                "chunkCount": len(chunks),
                "version": version,
                "errorMessage": None,
            },
        )
        await mongo.record_agent_run(
            {
                "organizationId": organization_id,
                "userId": user_id,
                "runType": "knowledge_ingest",
                "documentId": doc_id,
                "status": "success",
                "chunkCount": len(chunks),
                "embeddingModel": emb_info["model"],
            }
        )
        return updated or doc
    except Exception as exc:  # noqa: BLE001
        await postgres.update_knowledge_document(
            doc_id, organization_id, {"status": "failed", "errorMessage": str(exc)[:1000]}
        )
        await mongo.record_agent_run(
            {
                "organizationId": organization_id,
                "userId": user_id,
                "runType": "knowledge_ingest",
                "documentId": doc_id,
                "status": "failed",
                "errorMessage": str(exc)[:500],
            }
        )
        raise


async def reindex_document(doc_id: str, organization_id: str) -> dict[str, Any]:
    """Re-chunk + re-embed an existing document. Source bytes must be
    re-supplied by the caller for file/url sources (stored content is not
    kept in Postgres by design — original files live in object storage)."""
    doc = await postgres.get_knowledge_document(doc_id, organization_id)
    if not doc:
        raise LookupError("Document not found")
    if doc["sourceType"] == "text":
        # Text docs: content stored in Mongo agent run? For now require
        # caller to re-submit; text content is not persisted.
        raise ValueError("Re-index requires resubmitting the source content")
    raise ValueError("Re-index for file/url sources requires re-upload")


async def delete_document(doc_id: str, organization_id: str) -> bool:
    doc = await postgres.get_knowledge_document(doc_id, organization_id)
    if not doc:
        return False
    try:
        vector_store.delete_document(organization_id, doc_id)
    except Exception:
        pass  # index cleanup is best-effort; registry row is the truth
    return await postgres.delete_knowledge_document(doc_id, organization_id)


# --------------------------------------------------------------------------- #
# Retrieval (permission-aware RAG)
# --------------------------------------------------------------------------- #

async def retrieve_context(
    organization_id: str,
    query: str,
    user_roles: list[str],
    top_k: Optional[int] = None,
) -> list[dict[str, Any]]:
    """Return authorized knowledge chunks for a query.

    Steps: embed query → Pinecone search (org namespace + role/visibility
    metadata filters) → hydrate with registry data → threshold filter.
    """
    if not vector_store.configured():
        return []

    vector, _ = embeddings.embed_query(query)
    k = top_k or settings.rag_top_k
    matches = vector_store.search(
        organization_id,
        vector,
        top_k=k * 3,  # over-fetch, then threshold + dedupe
        allowed_roles=[r.lower() for r in user_roles],
        visibility="internal",
    )

    threshold = settings.rag_similarity_threshold
    results: list[dict[str, Any]] = []
    seen_docs: set[str] = set()
    for m in matches:
        score = m.get("score", 0)
        if score < threshold:
            continue
        meta = m.get("metadata") or {}
        doc_id = meta.get("documentId")
        # Verify against Postgres registry — never trust vector metadata alone
        if not doc_id or doc_id in seen_docs:
            continue
        reg = await postgres.get_knowledge_document(doc_id, organization_id)
        if not reg or reg.get("status") != "ready":
            continue
        # Role check against the registry record (authoritative)
        allowed = reg.get("allowedRoles") or []
        if allowed and not any(r.lower() in [a.lower() for a in allowed] for r in user_roles):
            continue
        seen_docs.add(doc_id)
        results.append(
            {
                "documentId": doc_id,
                "title": reg.get("title"),
                "sourceType": reg.get("sourceType"),
                "chunkIndex": meta.get("chunkIndex"),
                "score": round(score, 4),
                "text": meta.get("text") or meta.get("chunkText") or "",
            }
        )
        if len(results) >= k:
            break
    return results
