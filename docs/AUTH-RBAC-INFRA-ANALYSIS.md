# AgencyOS — Auth, RBAC, Data Stores & Environment Analysis

Date: 2026-01-01 · Scope: `services/auth` (NestJS), `services/ai-service` (FastAPI), `apps/admin-dashboard`, `apps/agency-web`, `packages/database` (Prisma), `docker-compose.yml`.

---

## 1. Roles — who exists now

After the HR / Payroll / Developer / Sales-Agent removal, exactly **5 roles** remain:

| Role (DB) | Clerk org role | Portal / home |
|---|---|---|
| `superadmin`, `super_admin` | `org:super_admin` | `/super-admin/*` — platform control plane, cross-org |
| `admin` | `org:admin` | `/` (admin dashboard) — full control inside own org |
| `support_agent` | `org:support_agent` | `/support/*` — helpdesk queue work |
| `client` | `org:client` | `/portal/*` — external client, own data only |

Removed: `hr_agent`, `agent` (sales), `employee`, plus the `payroll`/`developer` permission domains and their portals.

> Note: `proxy.ts` maps Clerk `org:member` → `client` and unknown roles fall back safely. Seed accounts: `trifusiondynamics@gmail.com` (superadmin), `admin@trifusiondynamics.com` (admin), `support.trifusion@gmail.com` (support), `bob.dev@…`, `client@apexretail.com` (client).

## 2. Permission model

Permissions are flat strings `domain:action`, stored in `auth.Permission`, joined via `auth.RolePermission` → `auth.UserRole` → `auth.User`. They are embedded into the JWT/Clerk-resolved payload at login (`user.permissions[]`).

**Full permission catalog (seeded):**
`crm:read/write`, `contact-submissions:read/write`, `billing:read/write`, `hr:read/write` *(legacy name — now gates user/org management)*, `projects:read/write`, `clients:read/write`, `payroll:read/write` *(dead — module removed)*, `helpdesk:read/write` + 11 granular (`assign`, `comment_internal`, `submit_resolution`, `verify_resolution`, `reopen`, `close`, `close_override`, `escalate`, `manage_sla`, `manage_routing`, `read_audit`), `documents:read/write`, `ai:read/write`, `analytics:read`, `automation:read/write`, `developer:read/write` *(dead)*, `super_admin:all`.

### Role → permission matrix (from `seed.ts`)

| Permission group | superadmin / super_admin | admin | support_agent | client |
|---|---|---|---|---|
| Everything (except `contact-submissions:*`) | ✅ all | — | — | — |
| crm, billing, projects, clients r/w | ✅ | ✅ | — | projects:read only |
| contact-submissions r/w | ❌ **denied by guard** | ✅ | — | — |
| hr:read / hr:write | ✅ | read + **write** (added — gates `/users` mgmt) | — | — |
| helpdesk read/write + granular | ✅ | most granular (no `manage_sla/routing/close_override`) | full granular set | read/write only |
| documents, ai, analytics, automation | ✅ | ✅ | — | — |
| payroll, developer, super_admin:all | ✅ (dead domains) | ❌ | — | — |

### Enforcement layers

1. **`JwtAuthGuard`** — Bearer token or `access_token` cookie → `AuthTokenService.resolveToken()`:
   - Clerk session JWT → verified via `CLERK_SECRET_KEY`, `clerkUserId` → DB user → canonical `JwtPayload`.
   - Legacy JWT → `JWT_ACCESS_SECRET` + Redis blocklist check.
2. **`RolesGuard` / `PermissionsGuard`** — read `@RequirePermissions(...)` / `@RequirePermission(...)` metadata; superadmin bypasses the permission list **but not** the contact-submissions deny rule and **not** object-level ownership checks.
3. **Object-level authorization** — e.g. `TicketAuthorizationService` enforces tenant/ownership/department scope *after* the permission gate. Possession of `helpdesk:assign` never grants access to a specific ticket.
4. **`UserThrottlerGuard`** (global `APP_GUARD`) — per-user rate limits, resolves identity from either token type.
5. **`ClientScopeGuard`** (gateway) — restricts client-role users to their own `clientId` scope on websockets/queries.
6. **Frontend `proxy.ts`** — `clerkMiddleware` + role→portal routing (UX gate only; real authZ is server-side).

### Endpoint → permission map (condensed)

- `/ai/*` → `ai:read`/`ai:write` (proposal, seo-audit, email-writer, meeting-summary, **chat**)
- `/tickets/*` → granular `helpdesk:*` (23 endpoints)
- `/departments`, `/routing-rules`, `/sla-policies` → `helpdesk:read` / `manage_sla` / `manage_routing`
- `/users/*` → `hr:read`/`hr:write`/`users:write`/`users:delete` ⚠️ see findings
- `/clients/*` → `clients:read/write`; `/projects/*` → `projects:read/write`
- `/billing` → `billing:read`; stubs (crm/contact/automation) → `crm:*`, `contact-submissions:*`, `automation:*`
- `/super-admin/*`, `/outbox/*` → `super_admin:all` (superadmin bypass anyway)
- `/notifications`, `/auth/me` etc. → authentication only

## 3. Data stores — what lives where

| Store | Used for | Evidence |
|---|---|---|
| **PostgreSQL** (`trifusion_db`, pgvector image) | Everything relational. Schemas: `auth` (users/roles/orgs/tokens), `crm`, `clients`, `projects`, `billing`, `hr`+`payroll` (tables still exist, modules removed), `helpdesk` (tickets/departments/SLA/routing/audit), `ai` (proposal/seo/email/meeting records), `analytics`, `automation`, `developer` (webhooks/outbox — outbox infra kept), `cms`, `audit`, `outbox`. ~88 models. | `schema.prisma` |
| **Redis** | Rate limiting (`RedisThrottlerStorage`, BullMQ queue connection), access-token blocklist (logout/revocation), cache (`RateLimitModule`). | `redis.module.ts`, `queue.redis.config.ts`, `access-token-blocklist.ts` |
| **MongoDB** | **Nothing at runtime.** `MONGODB_URL` is injected into the auth container but no code reads it; auth.service has "MongoDB removed" comments. Only `packages/database` dev scripts (`create-mongo-indexes.ts`, `test-mongo.ts`) use it. Container is dead weight — safe to drop or keep for future vector/search use. | grep: no `MongoClient` in `services/auth/src` |
| **S3-compatible storage** | Documents module; env-gated (`STORAGE_PROVIDER`, falls back to console/local without keys). | `s3.storage.provider.ts` |

## 4. AuthN/AuthZ flow (current, dual-mode)

```
Browser ── Clerk session cookie ──► admin-dashboard (Next.js)
   proxy.ts: clerkMiddleware → orgRole claim → portal route
   apiClient: getToken() → Bearer Clerk JWT (fallback: legacy cookie)
        │
        ▼
NestJS :8000  JwtAuthGuard → AuthTokenService
   ├─ Clerk JWT → @clerk/backend verify → clerkUserId → DB user + roles/permissions
   └─ Legacy JWT → jwt.verify(JWT_ACCESS_SECRET) + Redis blocklist
        │
        ▼  RolesGuard/PermissionsGuard (@RequirePermission*)
   superadmin → bypass | others → every required permission must be in payload
        │
        ▼  object-level checks (tenant, ownership, client scope)
   Service → Prisma (Postgres) | BullMQ (Redis) | ai-service (HTTP + X-Internal-Secret)
```

Webhooks: `POST /api/webhooks/clerk` (Svix-verified via `CLERK_WEBHOOK_SIGNING_SECRET`) provisions DB users on `user.created`.

## 5. Environment variables — audit & changes

### Fixed in this pass
- `docker-compose.yml` `auth-api`: added `AI_SERVICE_URL=http://ai-service:8000` (root `.env` points at the **production** URL — without the override, containerized auth would call prod AI), `AI_SERVICE_SECRET`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`, and `depends_on: ai-service`.
- Frontend builds already receive `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` as a build arg; runtime gets `CLERK_SECRET_KEY`.
- `seed.ts`: admin granted `hr:write` — `/users` create/update endpoints are gated on it (legacy permission name); without it org admins couldn't manage users.

### Still required from you
| Var | Where | Status |
|---|---|---|
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | root `.env` → ai-service | ⚠️ All placeholders (`your-…`). Chatbot returns **503** until a real key is set. |
| `CLERK_WEBHOOK_SIGNING_SECRET` | `services/auth/.env` + root `.env` | ⚠️ Empty — webhook returns 401 until `whsec_…` from Dashboard/`clerk webhooks listen` relay is set. |
| `STORAGE_*`, `S3_*` | auth | Optional — documents fall back to console provider. |
| `SMTP_*`/email provider keys | auth | Optional — emails fall back to console provider. |
| `SENTRY_DSN` | all | Optional. |

### Notes
- `MONGODB_URL` is set but unused — remove the `mongodb` service + volume if you want a leaner stack.
- Redis `maxmemory-policy` is `volatile-lru`; BullMQ requires `noeviction` — fix in `infra/docker` redis config before production.
- JWT secrets in compose have dev defaults; rotate for production.

## 6. AI chatbot agent — what was built

**Pipeline:** dashboard `/ai/assistant` page → `POST /api/ai/chat` (NestJS, `ai:write` permission + adaptive throttle) → `POST ai-service:8000/internal/chat` (`X-Internal-Secret`) → LLM.

**New/changed:**
- `services/ai-service/app/services/agent.py` — AgencyOS assistant persona: knows all modules, roles, ticket workflows; role/org-aware system prompt; bilingual (Hinglish OK).
- `services/ai-service/app/services/llm_client.py` — rewritten: real multi-turn chat (system + bounded 20-message history), **provider failover** (Gemini → Anthropic → OpenAI, whichever keys exist), placeholder-key filtering, all calls run in `asyncio.to_thread` (no event-loop blocking), legacy single-turn methods preserved.
- `app/routers/chat.py` — accepts `userContext`/`systemPrompt`, returns `{reply, provider}`; **503** when no provider configured, **502** when all providers fail.
- `app/config.py` — `agent_system_prompt` env override.
- `ai.service.ts`/`ai.controller.ts` — forwards caller role/org into `userContext`.
- Lazy client init → service boots fine with missing keys (verified: returns clean 503, container stays healthy).

**To activate:** put any one real key in root `.env` (e.g. `GEMINI_API_KEY=AIza…` — cheapest), then `docker compose up -d ai-service` (no rebuild needed — env-only change). The `/ai/assistant` page in the dashboard works immediately after.

## 7. Findings / recommended fixes

1. **`users:write` / `users:delete` permissions don't exist in DB** — `users.controller` org-archive and parts of `super-admin.controller` reference them; only superadmin bypass saves them. Either seed these permissions or repurpose to `hr:*`.
2. **Dead permission domains** — `payroll:*`, `developer:*`, `hr:*` remain seeded/granted though modules are gone. Harmless but noisy; a cleanup migration could prune them (careful: `hr:*` still gates `/users`).
3. **`stubs.controller` + `useLeads.ts`** — CRM endpoints are stubs; leads UI hook is dead code.
4. **MongoDB container** — unused, remove.
5. **Two superadmin role names** (`superadmin`, `super_admin`) — legacy duplication; guards accept both.
6. **Contact submissions hard-deny for superadmin** — intentional, documented in both guards.
