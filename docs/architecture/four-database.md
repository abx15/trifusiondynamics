# Four-Database Architecture

AgencyOS uses four data stores, each with a single clear responsibility.

| Store | Technology | Owner service | Responsibility |
|---|---|---|---|
| **PostgreSQL** | Prisma ORM, schemas per domain | `services/auth` (PrismaService), `services/ai-service` (asyncpg, `ai` schema only) | Source of truth: users, roles, permissions, orgs, clients, projects, tickets, billing, AI metadata (conversation index, knowledge registry, usage events). |
| **MongoDB** | Motor (async) | `services/ai-service` (`app/db/mongo.py`) | Flexible documents: `ai_conversations`, `ai_messages` (full bodies), `ai_agent_runs` (30-day TTL). |
| **Redis** | ioredis / BullMQ | `services/auth` | Rate limiting, token blocklist, BullMQ queues, cache, throttler storage. |
| **Pinecone** | pinecone-client (serverless) | `services/ai-service` (`app/services/vector_store.py`) | Embeddings for knowledge-base RAG. Namespace per org (`org_<id>`). Never a source of truth for authz. |

## Rules

- Postgres is authoritative for users/roles/permissions and all business records.
- MongoDB holds only AI conversation/agent documents — never business entities.
- Redis holds only ephemeral data (TTL'd keys, queues, caches) — never business records.
- Pinecone holds only derived vectors — document ACLs are re-verified against the Postgres `ai."AiKnowledgeDocument"` registry on every retrieval.
- AI service accesses Postgres **only** the `ai` schema via raw asyncpg — it does not use Prisma and cannot touch auth/business tables.

## Collections (MongoDB `agencyos_ai`)

- `ai_conversations` — index mirror (id, org, user, title, counts, timestamps)
- `ai_messages` — message bodies (conversationId, org, user, role, content, metadata)
- `ai_agent_runs` — ingestion/execution traces, TTL 30 days

## Pinecone

- Index: `PINECONE_INDEX` (default `agencyos-knowledge`), cosine, serverless.
- Dimension must match the embedding provider: OpenAI `text-embedding-3-small` = 1536, Gemini `text-embedding-004` = 768. Changing providers requires re-indexing.
- Vector id format: `<documentId>_v<version>_<chunkIndex>`.
- Metadata per chunk: `documentId`, `organizationId`, `version`, `title`, `sourceType`, `chunkIndex`, `visibility`, `allowedRoles`, `category`, `embeddingModel`, `text` (≤4000 chars).

## Health endpoints

- `GET /health` (ai-service) — liveness, no dependencies.
- `GET /ready` (ai-service) — postgres/mongodb/pinecone status; 503 when degraded.
- NestJS `/api/health/*` — auth service dependency checks (existing).

## Failure handling

- Mongo/Postgres/Pinecone unconfigured → features degrade: chat works without persistence/RAG; knowledge endpoints return errors; service stays up (lazy clients, verified at startup in logs).
- Pinecone unconfigured → `retrieve_context` returns `[]`, chat answers without citations.
- Embedding provider missing → ingestion fails with a clear registry `failed` status.
