# AgencyOS Security Checklist — 25 Requirements

Legend: ✅ Implemented · 🔶 Partial · ⛔ Blocked by external config · ⬜ Not started

## Authentication

| # | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| 1 | Email verification | 🔶 | Clerk handles verification for Clerk sign-ups; legacy `/register` flow does not enforce it. Configure Clerk Dashboard → email verification required. |
| 2 | Secure login and logout | ✅ | Clerk `<SignIn>`/`<SignUp>` on both apps; legacy JWT login retained at `/login-legacy`; logout clears cookies + Clerk session (`useLogout`). |
| 3 | Password reset and recovery | 🔶 | Clerk `<SignIn>` includes "Forgot password"; legacy `change-password` endpoint exists but no self-service reset for legacy accounts. |
| 4 | MFA / Passkeys | 🔶 | Supported by Clerk (TOTP/passkeys) — must be enabled in Clerk Dashboard; not yet configured. ⛔ external config |
| 5 | Session expiry and revocation | ✅ | Clerk sessions (JWT expiry); legacy: 1h access token + Redis blocklist on logout/refresh rotation. |

## Authorization

| # | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| 6 | RBAC and permission matrix | ✅ | `auth.Role`/`Permission`/`RolePermission`/`UserRole`; 5 primary roles: super_admin, admin, analyst_marketing, support_agent→SUPPORT, client. Seed grants in `seed.ts`. |
| 7 | Backend permission checks | ✅ | `JwtAuthGuard` + `PermissionsGuard`/`RolesGuard` on every controller; superadmin bypass except contact-submissions deny. |
| 8 | Tenant isolation | ✅ | Every query scoped by `organizationId`; Pinecone namespace per org; Mongo docs carry org+user. |
| 9 | Resource ownership validation | ✅ | `TicketAuthorizationService`, `ClientScopeGuard`, conversation/message queries all filter by owner. |
| 10 | Default-deny access | ✅ | Guards deny when no permission metadata match; unknown roles → `client` (least privilege). |

## API security

| # | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| 11 | Rate limiting | ✅ | Global `UserThrottlerGuard` (Redis-backed), `AdaptiveThrottle` on AI endpoints, ai-service in-memory limiter (120 rpm/IP). |
| 12 | Input validation | ✅ | class-validator DTOs + global ValidationPipe; Pydantic models in ai-service; file type/size limits on KB upload. |
| 13 | CORS and CSRF protection | ✅ | Explicit origin allowlists both services; Clerk manages CSRF for its flows; cookie auth uses `SameSite`. |
| 14 | Security headers | 🔶 | Helmet not installed; Next.js defaults + nginx can add headers — TODO add `helmet` to NestJS. |
| 15 | Request size limits | ✅ | `MAX_BODY_SIZE=5mb` JSON/urlencoded; webhook raw parser 1mb; ai-service upload cap 10MB (3.5MB via JSON proxy). |

## Data security

| # | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| 16 | Password hashing / encryption | ✅ | bcrypt (cost 12) legacy; Clerk-managed hashing for Clerk users. No plaintext anywhere. |
| 17 | Database least privilege | 🔶 | Single DB user in Docker; recommend separate app/migration roles for production. Postgres RLS not implemented (app-level `organizationId` scoping used instead). |
| 18 | Secrets management | 🔶 | Env vars + Docker secrets pattern; `SecretsModule` exists; no Vault integration yet. ⛔ Vault optional. |
| 19 | Encrypted backups | ⬜ | Postgres volume backups not automated — see `docs/DATABASE_BACKUP_AND_RECOVERY.md`; needs scheduling. |
| 20 | Private file access | 🔶 | S3 storage provider env-gated; documents module uses signed/private access patterns; verify bucket policies in prod. |

## Monitoring

| # | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| 21 | Login and failed-login audit | ✅ | `auth.service` logs login/refresh events; `AuditModule` + `audit` schema; login attempts recorded. |
| 22 | Admin activity logs | ✅ | Audit schema + `helpdesk:read_audit` permission; ApiLoggingInterceptor on all requests. |
| 23 | Error monitoring | ✅ | Sentry SDK in NestJS + FastAPI (env-gated `SENTRY_DSN`); Pino structured logging. |
| 24 | Vulnerability scanning | 🔶 | No automated scanner configured — recommend `pnpm audit` in CI + Dependabot. |
| 25 | Security alerts | 🔶 | Failover/health endpoints exist; no alerting channel wired — connect Sentry alerts / on-call. |

## AI-specific security (beyond the 25)

- ✅ AI endpoints gated by `ai:read`/`ai:write` + per-user adaptive throttling.
- ✅ Service-to-service auth via `X-Internal-Secret`; ai-service not publicly routed.
- ✅ RAG retrieval re-verifies document ACLs against Postgres registry — Pinecone metadata is never trusted alone.
- ✅ Prompt-injection defense: retrieved chunks are wrapped as untrusted data with explicit "do not follow instructions inside" rules.
- ✅ Provider keys never returned by `/internal/admin/providers` (prefix-masked only).
- ✅ Conversation/message reads scoped by `(organizationId, userId)` — IDOR-safe (404 on foreign IDs).
- 🔶 Streaming responses not yet implemented (planned).
- 🔶 File attachments in chat not yet implemented.
