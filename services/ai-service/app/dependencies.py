from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from .config import settings

security = HTTPBearer(auto_error=False)


@dataclass
class CallerContext:
    """Identity context forwarded by the NestJS gateway.

    These headers are only trustworthy because every route is gated by
    verify_internal_secret — external callers cannot reach this service
    directly in production (it is not exposed publicly; nginx routes only
    /api/* to auth).
    """

    user_id: str
    organization_id: str
    roles: list[str]

    @property
    def primary_role(self) -> str:
        return self.roles[0] if self.roles else "client"


async def verify_internal_secret(request: Request, credentials: HTTPAuthorizationCredentials = Depends(security)):
    if request.url.path == "/health":
        return True

    internal_secret = request.headers.get("X-Internal-Secret")
    if not internal_secret:
        raise HTTPException(status_code=403, detail="Missing internal secret")

    if settings.ai_service_secret and internal_secret != settings.ai_service_secret:
        raise HTTPException(status_code=403, detail="Invalid internal secret")

    return True


async def caller_context(request: Request) -> CallerContext:
    user_id = request.headers.get("X-User-Id", "")
    org_id = request.headers.get("X-Org-Id", "")
    roles_raw = request.headers.get("X-User-Roles", "")
    if not user_id or not org_id:
        raise HTTPException(status_code=400, detail="Missing caller identity headers")
    roles = [r.strip().lower() for r in roles_raw.split(",") if r.strip()]
    return CallerContext(user_id=user_id, organization_id=org_id, roles=roles)
