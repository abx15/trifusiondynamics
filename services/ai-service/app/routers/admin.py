"""AI platform admin/usage API — proxied by NestJS with ai:read permission."""

from typing import Optional

from fastapi import APIRouter, Depends, Query

from ..config import settings
from ..db import postgres
from ..dependencies import verify_internal_secret, caller_context, CallerContext
from ..services import vector_store

router = APIRouter(
    prefix="/internal/admin", tags=["ai-admin"],
    dependencies=[Depends(verify_internal_secret)],
)


@router.get("/usage")
async def usage(
    ctx: CallerContext = Depends(caller_context),
    days: int = Query(default=30, le=365),
):
    return await postgres.usage_summary(ctx.organization_id, days)


@router.get("/providers")
async def providers(ctx: CallerContext = Depends(caller_context)):
    """Provider configuration status — never returns key material."""
    def _mask(key: Optional[str]) -> dict:
        if not key:
            return {"configured": False}
        return {"configured": True, "prefix": key[:7] + "…" + key[-4:]}

    from ..services.llm_client import _real_key

    return {
        "chat": {
            "gemini": _mask(_real_key(settings.gemini_api_key)),
            "anthropic": _mask(_real_key(settings.anthropic_api_key)),
            "openai": _mask(_real_key(settings.openai_api_key)),
        },
        "embeddings": _embedding_block(),
        "vectorStore": vector_store.health(),
    }


def _embedding_block() -> dict:
    from ..services import embeddings

    try:
        info = embeddings.active_embedding_info()
        return {"status": "ok", **info}
    except Exception as exc:  # noqa: BLE001
        return {"status": "unconfigured", "error": str(exc)}
