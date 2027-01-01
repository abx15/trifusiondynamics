# TriFusion Dynamics — Single-Company Portal Architecture

## Product boundary

TriFusion Dynamics is a single-company operating portal, not a multi-company SaaS product. The public website, internal staff dashboards, and client portal share one backend and one company organization record. Existing organization scoping is retained during migration to avoid breaking data ownership and foreign-key relationships.

The product does not expose separate CRM, Leads, Billing, Payroll, HRMS, LMS, or Helpdesk products as primary navigation modules. Existing tables and APIs must not be dropped until their consumers and stored data have been migrated safely.

## Roles

The target role set is:

- `SUPER_ADMIN`: system configuration, security, role/permission administration, audit and platform-wide operational oversight.
- `ADMIN`: company operations, clients, projects, website contact submissions, and team administration within the company.
- `ANALYST_MARKETING`: approved website, campaign, traffic and conversion analytics. No individual contact submission content.
- `SUPPORT`: assigned client communication and limited project context.
- `CLIENT`: own profile, assigned projects, milestones, approved documents, messages and notifications.

Public registration must never accept a role or permission from the browser. New public registrations must be assigned `CLIENT` by the server. Admin and Super Admin accounts are provisioned through a trusted administrative process.

## Contact form access policy

- Anonymous website visitors can create a contact submission.
- The organization target is resolved by the server from `DEFAULT_ORGANIZATION_ID` or the seeded `tfx-ai-demo-org`; a visitor-supplied `orgId` is ignored.
- Individual submissions are readable and writable by `ADMIN` only.
- `SUPER_ADMIN` is explicitly denied individual contact submission read/write access, even though it has elevated permissions elsewhere.
- Analyst access, if needed, must be to aggregated metrics that do not return individual names, email addresses, phone numbers or message bodies.
- A contact submission is not automatically a client account.
- Admin can mark a submission contacted or archive it. Converting it into a CRM lead is not part of the target workflow.

## Data and infrastructure decisions

| Technology | Responsibility | Decision |
| --- | --- | --- |
| PostgreSQL | Users, roles, permissions, clients, projects, submissions, messages, documents metadata, audit records | Primary source of truth |
| Prisma | Schema, migrations and typed data access | Retain |
| Redis | Cache, distributed throttling, background queues and temporary state | Retain |
| BullMQ | Email, notification and background jobs | Use existing queue infrastructure |
| pgvector | Embeddings and retrieval for the first RAG implementation | Prefer before adding a separate vector database |
| MongoDB | No current domain requirement | Do not add |
| Pinecone | Optional external vector search at a later scale threshold | Do not add initially |
| Object storage | Private client files and project attachments | Retain existing storage abstraction; issue short-lived signed URLs |
| NestJS | Authentication, RBAC, business APIs and resource authorization | Primary API |
| FastAPI | LLM orchestration and AI retrieval | Keep behind authenticated internal API |

## Security requirements

1. Enforce authorization in backend guards and resource services, not only by hiding frontend navigation.
2. Do not grant Admin a blanket permission bypass.
3. Keep client/project/document queries scoped to the authenticated user's allowed resources.
4. Keep Super Admin denied from individual contact submission endpoints.
5. Do not expose secrets, private storage URLs, raw prompt context or contact messages in logs.
6. Use database migrations; do not use production `prisma db push`.
7. Preserve the current Organization model until the single-company data migration has been reviewed and backed up.

## Delivery phases

This PR establishes the Admin-owned contact submission workflow and the initial permission boundary. The remaining phases are intentionally tracked here and must be completed on this same feature branch before the PR is considered ready to merge.

- [x] Add dedicated contact-submission read/write permissions for Admin.
- [x] Remove the Admin blanket bypass from both permission guards.
- [x] Explicitly deny Super Admin access to individual contact submissions.
- [x] Resolve public contact submission organization on the server rather than trusting a query parameter.
- [x] Add organization-scoped contact submission status updates.
- [x] Replace the contact inbox's CRM lead promotion action with contacted/archive actions.
- [x] Remove legacy CRM, Billing, HR, Payroll and ticket navigation from the main sidebar.
- [ ] Consolidate the role catalogue to the five target roles with a non-destructive migration for existing users and assignments.
- [ ] Implement secure client self-registration, email verification and server-assigned CLIENT role.
- [ ] Implement client-to-project linking and client-scoped project, milestone and document APIs.
- [ ] Implement the Analyst Marketing and Support dashboards with backend-enforced data scopes.
- [ ] Implement client/support messaging and email/in-app notification workflows.
- [ ] Complete AI assistant streaming, role-aware tools, RAG retrieval, usage limits and cost tracking.
- [ ] Add automated guard, contact submission, registration, client isolation and document authorization tests.
- [ ] Run the full monorepo lint, typecheck, unit, integration and E2E suites before merge.
- [ ] Verify deployment environment variables, database migrations, backups and production monitoring.

## Database migration caution

Do not delete CRM, billing, HR, payroll or helpdesk schema models as part of navigation cleanup. Existing models may still be referenced by services, seed scripts, migrations, reports or historical records. Remove them only after the dependency graph and data-retention requirements have been verified and a reversible migration plan is available.
