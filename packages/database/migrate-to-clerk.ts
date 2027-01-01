/**
 * migrate-to-clerk.ts — one-shot migration of AgencyOS orgs/users into Clerk.
 *
 * What it does (idempotent — safe to re-run):
 *   1. Creates a Clerk Organization per auth.Organization and stores
 *      clerkOrgId back on the row.
 *   2. Creates a Clerk user per auth.User (external_id = user.id, no
 *      password — users set one via "Forgot password" on first sign-in)
 *      and stores clerkUserId back on the row.
 *   3. Creates an org membership per user with the Clerk org role that
 *      matches the user's highest-priority DB role.
 *
 * Usage:
 *   DATABASE_URL=... DIRECT_URL=... CLERK_SECRET_KEY=sk_test_... \
 *     pnpm --filter @agency-os/database exec ts-node migrate-to-clerk.ts [--apply]
 *
 * Without --apply it runs in dry-run mode and only prints the plan.
 */

import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const CLERK_API = 'https://api.clerk.com/v1';
const APPLY = process.argv.includes('--apply');

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

const secretKey = process.env.CLERK_SECRET_KEY;
if (!secretKey) {
  console.error('CLERK_SECRET_KEY is required');
  process.exit(1);
}

async function clerk<T = any>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${CLERK_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new Error(
      `Clerk ${method} ${path} -> ${res.status}: ${JSON.stringify(data?.errors ?? data)}`,
    );
  }
  return data as T;
}

/** DB role name -> Clerk org role key. Returns null for unknown roles. */
function mapRoleToClerkKey(dbRoleName: string): string | null {
  const n = dbRoleName.toLowerCase().trim();
  if (n === 'superadmin' || n === 'super_admin') return 'org:super_admin';
  if (n === 'admin') return 'org:admin';
  if (n === 'support_agent' || n === 'support') return 'org:support_agent';
  if (n === 'client') return 'org:client';
  return null;
}

const ROLE_PRIORITY = [
  'superadmin',
  'super_admin',
  'admin',
  'support_agent',
  'client',
];

function pickPrimaryRole(roleNames: string[]): string | null {
  const normalized = roleNames.map((r) => r.toLowerCase().trim());
  for (const candidate of ROLE_PRIORITY) {
    if (normalized.includes(candidate)) return candidate;
  }
  return roleNames[0] ?? null;
}

function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? '', last: parts.slice(1).join(' ') };
}

async function main() {
  console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}`);

  // ── 1. Organizations ──────────────────────────────────────────────
  const orgs = await prisma.organization.findMany();
  console.log(`\nOrganizations: ${orgs.length}`);

  for (const org of orgs) {
    if (org.clerkOrgId) {
      console.log(`  = ${org.name} already linked (${org.clerkOrgId})`);
      continue;
    }
    if (!APPLY) {
      console.log(`  + would create Clerk org for "${org.name}" (slug: ${org.slug})`);
      continue;
    }
    const created = await clerk<{ id: string }>('POST', '/organizations', {
      name: org.name,
      slug: org.slug,
    });
    await prisma.organization.update({
      where: { id: org.id },
      data: { clerkOrgId: created.id },
    });
    console.log(`  + created Clerk org ${created.id} for "${org.name}"`);
  }

  // ── 2. Users ──────────────────────────────────────────────────────
  const users = await prisma.user.findMany({
    include: { roles: { include: { role: true } } },
  });
  console.log(`\nUsers: ${users.length}`);

  const orgById = new Map(orgs.map((o) => [o.id, o]));

  for (const user of users) {
    if (user.clerkUserId) {
      console.log(`  = ${user.email} already linked (${user.clerkUserId})`);
      continue;
    }

    const { first, last } = splitName(user.name);
    const payload: Record<string, unknown> = {
      email_address: [user.email],
      external_id: user.id,
      skip_password_requirement: true,
      public_metadata: {
        dbUserId: user.id,
        linkedClientId: user.linkedClientId ?? null,
      },
    };
    if (first) payload.first_name = first;
    if (last) payload.last_name = last;

    if (!APPLY) {
      console.log(`  + would create Clerk user for ${user.email} (ext: ${user.id})`);
      continue;
    }

    const created = await clerk<{ id: string }>('POST', '/users', payload);
    await prisma.user.update({
      where: { id: user.id },
      data: { clerkUserId: created.id },
    });
    user.clerkUserId = created.id;
    console.log(`  + created Clerk user ${created.id} for ${user.email}`);
  }

  // ── 3. Org memberships ────────────────────────────────────────────
  console.log('\nMemberships:');
  let memberships = 0;

  for (const user of users) {
    const org = orgById.get(user.organizationId);
    // In dry-run mode treat missing ids as present so the plan is complete.
    const clerkOrgId = org?.clerkOrgId ?? (APPLY ? null : 'dry_org');
    const clerkUserId = user.clerkUserId ?? (APPLY ? null : 'dry_user');
    if (!clerkOrgId || !clerkUserId) continue;

    const roleNames = user.roles.map((ur) => ur.role.name);
    const primary = pickPrimaryRole(roleNames);
    const clerkRole = primary ? mapRoleToClerkKey(primary) : null;
    if (!clerkRole) {
      console.log(`  ! ${user.email}: no mappable role (${roleNames.join(', ')}) — skipped`);
      continue;
    }

    if (!APPLY) {
      console.log(
        `  + would add ${user.email} to ${org.name} as ${clerkRole}`,
      );
      memberships++;
      continue;
    }

    try {
      await clerk(
        'POST',
        `/organizations/${clerkOrgId}/memberships`,
        { user_id: clerkUserId, role: clerkRole },
      );
      memberships++;
      console.log(`  + ${user.email} -> ${org.name} as ${clerkRole}`);
    } catch (err) {
      // Already a member (e.g. script re-run after partial failure)
      console.log(`  ! ${user.email}: ${(err as Error).message}`);
    }
  }

  console.log(`\nDone. ${APPLY ? '' : '(dry run — pass --apply to execute) '}${memberships} memberships ${APPLY ? 'created' : 'planned'}.`);
  console.log('Note: users have no password in Clerk yet — they set one via "Forgot password" on first sign-in.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
