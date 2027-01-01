"""Embedding generation with provider failover.

OpenAI `text-embedding-3-small` (1536 dims) is preferred; Gemini
`text-embedding-004` (768 dims) is the fallback. The active provider and model
are recorded on every knowledge document so re-indexing can detect drift.
"""

from typing import Optional

from google import genai
import openai

from ..config import settings

EMBEDDING_PROVIDERS = {
    "openai": {"model": "text-embedding-3-small", "dims": 1536},
    "gemini": {"model": "text-embedding-004", "dims": 768},
}

_active: Optional[tuple[str, str, int]] = None  # (provider, model, dims)
_gemini_client: Optional[genai.Client] = None


def _pick_provider() -> tuple[str, str, int]:
    global _active, _gemini_client
    if _active:
        return _active

    pref = (settings.embedding_provider or "auto").lower()
    order = [pref] if pref in EMBEDDING_PROVIDERS else ["openai", "gemini"]
    if pref == "auto":
        order = ["openai", "gemini"]

    for name in order:
        if name == "openai" and settings.openai_api_key:
            model = settings.embedding_model or EMBEDDING_PROVIDERS["openai"]["model"]
            _active = ("openai", model, EMBEDDING_PROVIDERS["openai"]["dims"])
            return _active
        if name == "gemini" and settings.gemini_api_key:
            model = settings.embedding_model or EMBEDDING_PROVIDERS["gemini"]["model"]
            _gemini_client = genai.Client(api_key=settings.gemini_api_key)
            _active = ("gemini", model, EMBEDDING_PROVIDERS["gemini"]["dims"])
            return _active
    raise RuntimeError(
        "No embedding provider configured. Set OPENAI_API_KEY or GEMINI_API_KEY."
    )


def active_embedding_info() -> dict:
    provider, model, dims = _pick_provider()
    return {"provider": provider, "model": model, "dimensions": dims}


def embed_texts(texts: list[str]) -> tuple[list[list[float]], dict]:
    """Embed a batch of texts. Returns (vectors, info)."""
    provider, model, _ = _pick_provider()
    if provider == "openai":
        client = openai.OpenAI(api_key=settings.openai_api_key)
        resp = client.embeddings.create(model=model, input=texts)
        vectors = [d.embedding for d in resp.data]
    else:
        result = _gemini_client.models.embed_content(
            model=model,
            contents=texts,
            config={"task_type": "RETRIEVAL_DOCUMENT"},
        )
        vectors = [list(e.values) for e in result.embeddings]
    return vectors, {"provider": provider, "model": model}


def embed_query(text: str) -> tuple[list[float], dict]:
    provider, model, _ = _pick_provider()
    if provider == "openai":
        client = openai.OpenAI(api_key=settings.openai_api_key)
        resp = client.embeddings.create(model=model, input=[text])
        return resp.data[0].embedding, {"provider": provider, "model": model}
    result = _gemini_client.models.embed_content(
        model=model,
        contents=text,
        config={"task_type": "RETRIEVAL_QUERY"},
    )
    return list(result.embeddings[0].values), {"provider": provider, "model": model}
