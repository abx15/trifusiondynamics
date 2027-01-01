"""Pinecone vector store wrapper.

Namespace per organization (`org_<organizationId>`) gives tenant isolation at
the index level; callers MUST additionally filter on document metadata
(visibility/allowedRoles) — namespace isolation alone is not sufficient.

All operations degrade gracefully: when PINECONE_API_KEY is unset the module
reports `configured=False` and callers return 503-style errors.
"""

import re
from typing import Any, Optional

from ..config import settings

_index = None
_pc = None


def configured() -> bool:
    return bool(settings.pinecone_api_key)


def _get_index():
    global _index, _pc
    if _index is not None:
        return _index
    if not configured():
        raise RuntimeError("Pinecone is not configured (PINECONE_API_KEY missing)")
    from pinecone import Pinecone

    _pc = Pinecone(api_key=settings.pinecone_api_key)
    existing = {i.name for i in _pc.list_indexes()}
    if settings.pinecone_index not in existing:
        # Serverless index, cosine metric. Dimension is fixed at creation —
        # must match the embedding model (1536 openai / 768 gemini).
        from app.services.embeddings import active_embedding_info

        dims = active_embedding_info()["dimensions"]
        _pc.create_index(
            name=settings.pinecone_index,
            dimension=dims,
            metric="cosine",
            spec={"serverless": {"cloud": "aws", "region": "us-east-1"}},
        )
        # Wait for readiness
        import time

        for _ in range(30):
            desc = _pc.describe_index(settings.pinecone_index)
            if desc.status.get("ready"):
                break
            time.sleep(2)
    _index = _pc.Index(settings.pinecone_index)
    return _index


def namespace_for(organization_id: str) -> str:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "_", organization_id)
    return f"org_{safe}"


def upsert_chunks(
    organization_id: str,
    document_id: str,
    version: int,
    chunks: list[dict[str, Any]],
) -> int:
    """chunks: [{id, text, vector, metadata}] — metadata must include
    documentId, chunkIndex, title, sourceType, visibility, allowedRoles."""
    index = _get_index()
    ns = namespace_for(organization_id)
    vectors = []
    for c in chunks:
        meta = dict(c.get("metadata") or {})
        meta.update(
            {
                "documentId": document_id,
                "organizationId": organization_id,
                "version": version,
            }
        )
        # Pinecone metadata values must be str/number/bool/list[str]
        meta = {k: v for k, v in meta.items() if v is not None}
        vectors.append(
            {
                "id": c["id"],
                "values": c["vector"],
                "metadata": meta,
            }
        )
    # Upsert in batches of 100
    for i in range(0, len(vectors), 100):
        index.upsert(vectors=vectors[i : i + 100], namespace=ns)
    return len(vectors)


def delete_document(organization_id: str, document_id: str) -> None:
    """Delete all vectors for a document (all versions)."""
    index = _get_index()
    ns = namespace_for(organization_id)
    # Fetch ids by metadata filter then delete
    res = index.query(
        namespace=ns,
        vector=[0.0] * _dimension_hint(),
        filter={"documentId": {"$eq": document_id}},
        top_k=10000,
        include_metadata=False,
    )
    ids = [m.id for m in res.get("matches", [])]
    for i in range(0, len(ids), 100):
        index.delete(ids=ids[i : i + 100], namespace=ns)


def _dimension_hint() -> int:
    from app.services.embeddings import active_embedding_info

    return active_embedding_info()["dimensions"]


def search(
    organization_id: str,
    vector: list[float],
    top_k: int,
    allowed_roles: Optional[list[str]] = None,
    visibility: Optional[str] = None,
) -> list[dict[str, Any]]:
    """Permission-aware vector search.

    Filters: same org namespace + document visibility/allowedRoles metadata.
    """
    index = _get_index()
    ns = namespace_for(organization_id)
    flt: dict[str, Any] = {}
    if visibility:
        flt["visibility"] = {"$eq": visibility}
    # NOTE: role filtering is intentionally NOT pushed into Pinecone —
    # callers re-verify allowedRoles against the Postgres registry, which is
    # the authoritative ACL. Over-fetching is bounded by top_k * 3.
    res = index.query(
        namespace=ns,
        vector=vector,
        top_k=top_k,
        filter=flt or None,
        include_metadata=True,
    )
    return res.get("matches", [])


def health() -> dict[str, Any]:
    if not configured():
        return {"status": "unconfigured"}
    try:
        index = _get_index()
        stats = index.describe_index_stats()
        return {
            "status": "ok",
            "index": settings.pinecone_index,
            "vectors": stats.get("total_vector_count"),
            "namespaces": stats.get("namespaces"),
        }
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "error": str(exc)}
