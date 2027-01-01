from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from .config import settings
from .routers import (
    proposal_generator,
    seo_audit,
    email_writer,
    meeting_summary,
    chat,
    conversations,
    knowledge,
    admin,
)
import sentry_sdk
import os
import time
from collections import defaultdict
from fastapi import Request
from fastapi.responses import JSONResponse

sentry_dsn = os.getenv("SENTRY_DSN", "").strip()
if sentry_dsn and not sentry_dsn.startswith("https://placeholder"):
    try:
        sentry_sdk.init(
            dsn=sentry_dsn,
            traces_sample_rate=1.0,
            profiles_sample_rate=1.0,
        )
    except Exception as e:
        print(f"Warning: Sentry initialization failed: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Eagerly initialise datastore clients so connection problems surface at
    # startup in logs rather than on first request. Each store degrades
    # independently — a missing optional store never blocks the service.
    from .db import mongo, postgres

    if settings.mongodb_url:
        try:
            await mongo.get_db()
            print("[ai-service] MongoDB connected")
        except Exception as exc:
            print(f"[ai-service] MongoDB unavailable: {exc}")
    if settings.database_url:
        try:
            await postgres.get_pool()
            print("[ai-service] PostgreSQL connected")
        except Exception as exc:
            print(f"[ai-service] PostgreSQL unavailable: {exc}")
    yield
    await mongo.close()
    await postgres.close_pool()


app = FastAPI(
    title="Trifusion-Dynamics AI Service",
    description="Internal FastAPI service for AI functionality",
    version="2.0.0",
    lifespan=lifespan,
)

# CORS Configuration - Read from environment variable or use development defaults
cors_origins = os.getenv("CORS_ALLOWED_ORIGINS", "") or settings.cors_allowed_origins
if cors_origins:
    allowed_origins = [origin.strip() for origin in cors_origins.split(",")]
else:
    # Development defaults
    allowed_origins = [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:8000",
        "http://localhost:8001"
    ]

# Restrict allowed methods and headers instead of using wildcards.
ALLOWED_METHODS = ["GET", "POST", "DELETE", "OPTIONS"]
ALLOWED_HEADERS = ["Content-Type", "Authorization", "X-Internal-Secret", "X-Request-ID", "X-User-Id", "X-Org-Id", "X-User-Roles"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=ALLOWED_METHODS,
    allow_headers=ALLOWED_HEADERS,
)

# Lightweight in-memory rate limiter (defense in depth; the service is also
# protected by the X-Internal-Secret dependency). Per-client-IP, not distributed.
_RATE_LIMIT = 120
_RATE_WINDOW = 60  # seconds
_rate_store: dict[str, list[float]] = defaultdict(list)


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    client = request.client.host if request.client else "unknown"
    now = time.time()
    hits = _rate_store[client]
    # Drop timestamps outside the window
    _rate_store[client] = [t for t in hits if now - t < _RATE_WINDOW]
    if len(_rate_store[client]) >= _RATE_LIMIT:
        return JSONResponse(
            status_code=429,
            content={"detail": "Too many requests, please try again later."},
        )
    _rate_store[client].append(now)
    return await call_next(request)


app.include_router(proposal_generator.router)
app.include_router(seo_audit.router)
app.include_router(email_writer.router)
app.include_router(meeting_summary.router)
app.include_router(chat.router)
app.include_router(conversations.router)
app.include_router(knowledge.router)
app.include_router(admin.router)


@app.get("/health")
def health_check():
    return {"status": "ok", "environment": settings.environment}


@app.get("/ready")
async def readiness():
    """Dependency readiness — used by orchestrators. Internal only."""
    checks: dict[str, str] = {}
    try:
        from .db import mongo, postgres
        from .services import vector_store

        if settings.database_url:
            checks["postgres"] = "ok" if await postgres.ping() else "error"
        else:
            checks["postgres"] = "unconfigured"
        if settings.mongodb_url:
            checks["mongodb"] = "ok" if await mongo.ping() else "error"
        else:
            checks["mongodb"] = "unconfigured"
        checks["pinecone"] = vector_store.health().get("status", "unknown")
    except Exception as exc:  # noqa: BLE001
        checks["error"] = str(exc)
    healthy = all(v in ("ok", "unconfigured") for v in checks.values())
    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"status": "ready" if healthy else "degraded", "checks": checks},
    )


if __name__ == "__main__":
    port = int(os.getenv("PORT", 8000))
    uvicorn.run("app.main:app", host="0.0.0.0", port=port, reload=True)
