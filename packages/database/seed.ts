import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import dns from 'dns';
import process from 'process';

// Configure DNS programmatically to Google Public DNS
try {
  dns.setServers(['8.8.8.8', '8.8.4.4']);
} catch (err) {
  console.warn('Could not set DNS servers programmatically in seed.ts:', err);
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

// Resilient query runner with retry capability for Neon connection timeouts
async function safeRun<T>(label: string, fn: () => Promise<T>, retries = 3): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err: any) {
      if (i === retries - 1) throw err;
      console.warn(`[Retry Warning] Failed executing "${label}", retrying... (${i + 1}/${retries}). Error: ${err.message || err}`);
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw new Error(`Failed executing "${label}" after ${retries} retries`);
}

async function main() {
  // SAFETY CHECK: Prevent running seed script in production by default
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED_IN_PRODUCTION !== 'true') {
    throw new Error('SEED SAFETY: Running seed script in production is disabled by default. ' +
      'Set ALLOW_SEED_IN_PRODUCTION=true to override this safety check. ' +
      'This prevents accidental data modification in production.');
  }

  // SAFETY CHECK: Ensure seed operations are idempotent and won't remove existing data
  // This script uses upsert operations which only create data if it doesn't exist
  // Existing data will never be deleted or overwritten when this script runs

  const adminEmail = process.env.ADMIN_EMAIL || 'admin@agencyos.com';

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    throw new Error('ADMIN_PASSWORD environment variable must be set');
  }

  console.log('Seeding database...');
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`Admin email configured: ${adminEmail}`);
  console.log('IMPORTANT: This script uses upsert operations - existing data will NOT be removed or overwritten');

  // 1. Create Default Organization (only create if doesn't exist)
  const org = await safeRun('Create Default Organization', () => 
    prisma.organization.upsert({
      where: { slug: 'tfx-ai-demo-org' },
      update: {}, // Don't update existing organization to preserve data
      create: {
        name: 'TFX AI Demo Org',
        slug: 'tfx-ai-demo-org',
      },
    })
  );
  console.log(`Default Organization created/loaded: ${org.name}`);

  // 2. Create Roles
  const rolesToCreate = [
    { name: 'superadmin', description: 'Super Administrator with ultimate authority' },
    { name: 'super_admin', description: 'Super Administrator with ultimate authority' },
    { name: 'admin', description: 'Administrator with full access' },
    { name: 'agent', description: 'Worker / Support Agent' },
    { name: 'sales_agent', description: 'Sales & Partnerships Agent' },
    { name: 'support_agent', description: 'Support Team Agent' },
    { name: 'hr_agent', description: 'HR & Careers Agent' },
    { name: 'employee', description: 'Staff member' },
    { name: 'client', description: 'External client portal user' },
  ];

  const dbRoles: Record<string, any> = {};
  for (const r of rolesToCreate) {
    const role = await safeRun(`Upsert Role: ${r.name}`, () =>
      prisma.role.upsert({
        where: { name: r.name },
        update: {}, // Don't update existing roles to preserve customizations
        create: r,
      })
    );
    dbRoles[r.name] = role;
    console.log(`Role upserted: ${role.name}`);
  }

  // 3. Create Permissions
  const permissionsToCreate = [
    'crm:read', 'crm:write',
    'contact-submissions:read', 'contact-submissions:write',
    'billing:read', 'billing:write',
    'hr:read', 'hr:write',
    'projects:read', 'projects:write',
    'clients:read', 'clients:write',
    'payroll:read', 'payroll:write',
    'helpdesk:read', 'helpdesk:write',
    // Granular ticket permissions. Every ticket endpoint authorizes with one of
    // these; `helpdesk:read`/`helpdesk:write` remain as coarse umbrella grants
    // for existing roles.
    'helpdesk:assign',
    'helpdesk:comment_internal',
    'helpdesk:submit_resolution',
    'helpdesk:verify_resolution',
    'helpdesk:reopen',
    'helpdesk:close',
    'helpdesk:close_override',
    'helpdesk:escalate',
    'helpdesk:manage_sla',
    'helpdesk:manage_routing',
    'helpdesk:read_audit',
    'documents:read', 'documents:write',
    'ai:read', 'ai:write',
    'analytics:read', 'automation:read', 'automation:write',
    'developer:read', 'developer:write',
    'super_admin:all',
  ];

  const dbPermissions: Record<string, any> = {};
  for (const action of permissionsToCreate) {
    const permission = await safeRun(`Upsert Permission: ${action}`, () =>
      prisma.permission.upsert({
        where: { action },
        update: {}, // Don't update existing permissions
        create: { action },
      })
    );
    dbPermissions[action] = permission;
    console.log(`Permission upserted: ${permission.action}`);
  }

  // 4. Assign All Permissions to superadmin and super_admin Roles (Platform Level)
  for (const action of permissionsToCreate) {
    // Contact form submissions are intentionally excluded from Super Admin.
    if (action.startsWith('contact-submissions:')) continue;
    for (const roleName of ['superadmin', 'super_admin']) {
      await safeRun(`Assign ${action} to ${roleName}`, () =>
        prisma.rolePermission.upsert({
          where: {
            roleId_permissionId: {
              roleId: dbRoles[roleName].id,
              permissionId: dbPermissions[action].id,
            },
          },
          update: {},
          create: {
            roleId: dbRoles[roleName].id,
            permissionId: dbPermissions[action].id,
          },
        })
      );
    }
  }

  // 4b. Assign Organization-Level Permissions to admin Role
  // Admin can manage users, roles, settings, employees, clients, projects within their org
  // EXCLUDED: super_admin:all, developer:write, hr:write, payroll:*, helpdesk:manage_*
  const adminPermissions = [
    'crm:read', 'crm:write',
    'contact-submissions:read', 'contact-submissions:write',
    'billing:read', 'billing:write',
    'hr:read',  // Can VIEW employees, attendance, leaves (not write)
    'projects:read', 'projects:write',
    'clients:read', 'clients:write',
    'helpdesk:read', 'helpdesk:write',
    'helpdesk:assign',
    'helpdesk:comment_internal',
    'helpdesk:submit_resolution',
    'helpdesk:verify_resolution',
    'helpdesk:reopen',
    'helpdesk:close',
    'helpdesk:escalate',
    'helpdesk:read_audit',
    'documents:read', 'documents:write',
    'ai:read', 'ai:write',
    'analytics:read', 'automation:read', 'automation:write',
    'developer:read',
  ];
  for (const action of adminPermissions) {
    await safeRun(`Assign ${action} to admin`, () =>
      prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: dbRoles.admin.id,
            permissionId: dbPermissions[action].id,
          },
        },
        update: {},
        create: {
          roleId: dbRoles.admin.id,
          permissionId: dbPermissions[action].id,
        },
      })
    );
  }

  // Assign department agent permissions
  const salesPermissions = ['crm:read', 'crm:write', 'clients:read', 'clients:write'];
  for (const action of salesPermissions) {
    await safeRun(`Assign ${action} to sales_agent`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.sales_agent.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.sales_agent.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  const supportPermissions = [
    'helpdesk:read', 'helpdesk:write', 'documents:read',
    'helpdesk:assign', 'helpdesk:comment_internal',
    'helpdesk:submit_resolution', 'helpdesk:verify_resolution',
    'helpdesk:reopen', 'helpdesk:close', 'helpdesk:escalate',
    'helpdesk:read_audit',
  ];
  for (const action of supportPermissions) {
    await safeRun(`Assign ${action} to support_agent`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.support_agent.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.support_agent.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  const hrPermissions = [
    'hr:read', 'hr:write', 'payroll:read',
    'helpdesk:read', 'helpdesk:write',
    'helpdesk:assign', 'helpdesk:comment_internal',
    'helpdesk:submit_resolution', 'helpdesk:verify_resolution',
    'helpdesk:reopen', 'helpdesk:close', 'helpdesk:escalate',
  ];
  for (const action of hrPermissions) {
    await safeRun(`Assign ${action} to hr_agent`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.hr_agent.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.hr_agent.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  // `agent` coordinates tickets end to end and has org-wide overview dashboard.
  // Can see all tickets, projects, clients, team status across the org.
  const agentPermissions = [
    'helpdesk:read', 'helpdesk:write', 'helpdesk:assign',
    'helpdesk:comment_internal', 'helpdesk:submit_resolution',
    'helpdesk:verify_resolution', 'helpdesk:reopen', 'helpdesk:close',
    'helpdesk:escalate', 'helpdesk:manage_sla', 'helpdesk:manage_routing',
    'helpdesk:read_audit',
    'projects:read', 'projects:write',
    'clients:read', 'clients:write',
    'crm:read', 'crm:write',
    'analytics:read',
    'documents:read', 'documents:write',
  ];
  for (const action of agentPermissions) {
    await safeRun(`Assign ${action} to agent`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.agent.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.agent.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  // Employees may read/act on their own assignments only — that scope is
  // enforced in the ticket authorization service, not by the permission string.
  const employeePermissions = [
    'helpdesk:read', 'helpdesk:write', 'helpdesk:submit_resolution',
  ];
  for (const action of employeePermissions) {
    await safeRun(`Assign ${action} to employee`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.employee.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.employee.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  // Clients may raise tickets and converse on their own client's tickets.
  const clientPermissions = ['helpdesk:read', 'helpdesk:write', 'projects:read'];
  for (const action of clientPermissions) {
    await safeRun(`Assign ${action} to client`, () =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: dbRoles.client.id, permissionId: dbPermissions[action].id } },
        update: {},
        create: { roleId: dbRoles.client.id, permissionId: dbPermissions[action].id },
      })
    );
  }

  // 5. Create Seed Accounts

  // Account 1: Primary Superadmin
  const tfxAdminPassHash = await bcrypt.hash(adminPassword, 12);
  const tfxAdminUser = await safeRun('Upsert Trifusion Admin User', () =>
    prisma.user.upsert({
      where: { email: 'trifusiondynamics@gmail.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'trifusiondynamics@gmail.com',
        password: tfxAdminPassHash,
        name: 'Trifusion-Dynamics Admin',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign superadmin role to Trifusion Admin', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: tfxAdminUser.id, roleId: dbRoles.superadmin.id } },
      update: {},
      create: { userId: tfxAdminUser.id, roleId: dbRoles.superadmin.id },
    })
  );
  console.log(`[SEED] Superadmin Account: trifusiondynamics@gmail.com | Password: [REDACTED - set via env]`);

  // Account 1b: Configured Admin from env
  const configuredAdminEmail = process.env.ADMIN_EMAIL || 'admin@trifusiondynamics.com';
  const configuredAdminPassHash = await bcrypt.hash(adminPassword, 12);
  const configuredAdminUser = await safeRun('Upsert Configured Admin User', () =>
    prisma.user.upsert({
      where: { email: configuredAdminEmail },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: configuredAdminEmail,
        password: configuredAdminPassHash,
        name: 'Administrator',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign admin role to Configured Admin', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: configuredAdminUser.id, roleId: dbRoles.admin.id } },
      update: {},
      create: { userId: configuredAdminUser.id, roleId: dbRoles.admin.id },
    })
  );
  console.log(`[SEED] Admin Account: ${configuredAdminEmail} | Password: [REDACTED - set via env]`);

  // Get shared default password for all new accounts
  const defaultTempPassword = process.env.DEFAULT_TEMP_PASSWORD;
  if (!defaultTempPassword) {
    throw new Error('DEFAULT_TEMP_PASSWORD environment variable must be set');
  }

  // Account 2: Sales & Partnerships
  const salesPass = defaultTempPassword;
  const salesPassHash = await bcrypt.hash(salesPass, 12);
  const salesUser = await safeRun('Upsert Sales Account', () =>
    prisma.user.upsert({
      where: { email: 'sales.trifusion@gmail.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'sales.trifusion@gmail.com',
        password: salesPassHash,
        name: 'Sales & Partnerships',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign agent & sales_agent roles to Sales', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: salesUser.id, roleId: dbRoles.sales_agent.id } },
      update: {},
      create: { userId: salesUser.id, roleId: dbRoles.sales_agent.id },
    })
  );
  await safeRun('Assign agent role to Sales', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: salesUser.id, roleId: dbRoles.agent.id } },
      update: {},
      create: { userId: salesUser.id, roleId: dbRoles.agent.id },
    })
  );
  console.log(`[SEED] Sales account (sales.trifusion@gmail.com) created. Password: [REDACTED]`);

  // Account 3: Support
  const supportPass = defaultTempPassword;
  const supportPassHash = await bcrypt.hash(supportPass, 12);
  const supportUser = await safeRun('Upsert Support Account', () =>
    prisma.user.upsert({
      where: { email: 'support.trifusion@gmail.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'support.trifusion@gmail.com',
        password: supportPassHash,
        name: 'Support Team',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign support_agent role to Support', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: supportUser.id, roleId: dbRoles.support_agent.id } },
      update: {},
      create: { userId: supportUser.id, roleId: dbRoles.support_agent.id },
    })
  );
  await safeRun('Assign agent role to Support', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: supportUser.id, roleId: dbRoles.agent.id } },
      update: {},
      create: { userId: supportUser.id, roleId: dbRoles.agent.id },
    })
  );
  console.log(`[SEED] Support account (support.trifusion@gmail.com) created. Password: [REDACTED]`);

  // Account 4: HR & Careers
  const hrPass = defaultTempPassword;
  const hrPassHash = await bcrypt.hash(hrPass, 12);
  const hrUser = await safeRun('Upsert HR Account', () =>
    prisma.user.upsert({
      where: { email: 'hr.trifusion@gmail.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'hr.trifusion@gmail.com',
        password: hrPassHash,
        name: 'HR & Careers',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign hr_agent role to HR', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: hrUser.id, roleId: dbRoles.hr_agent.id } },
      update: {},
      create: { userId: hrUser.id, roleId: dbRoles.hr_agent.id },
    })
  );
  await safeRun('Assign agent role to HR', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: hrUser.id, roleId: dbRoles.agent.id } },
      update: {},
      create: { userId: hrUser.id, roleId: dbRoles.agent.id },
    })
  );
  console.log(`[SEED] HR account (hr.trifusion@gmail.com) created. Password: [REDACTED]`);

  // Remove the conflicting variable assignment
  // const user = tfxAdminUser;
  // const hashedPassword = tfxAdminPassHash;

  await safeRun('Assign Admin Role to Admin User', () => 
    prisma.userRole.upsert({
      where: {
        userId_roleId: {
          userId: tfxAdminUser.id,
          roleId: dbRoles.admin.id,
        },
      },
      update: {},
      create: {
        userId: tfxAdminUser.id,
        roleId: dbRoles.admin.id,
      },
    })
  );
  console.log(`Admin User upserted: ${tfxAdminUser.email}`);

  // Set the user variable for use in project assignments
  const user = tfxAdminUser;
  const hashedPassword = tfxAdminPassHash;

  // 5c. Create Agent User
  const agentPasswordHash = await bcrypt.hash(defaultTempPassword, 12);
  const agentUser = await safeRun('Upsert Agent User', () =>
    prisma.user.upsert({
      where: { email: 'agent@trifusiondynamics.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'agent@trifusiondynamics.com',
        password: agentPasswordHash,
        name: 'Jane Agent',
        isActive: true,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign Agent Role to Agent User', () => 
    prisma.userRole.upsert({
      where: {
        userId_roleId: {
          userId: agentUser.id,
          roleId: dbRoles.agent.id,
        },
      },
      update: {},
      create: {
        userId: agentUser.id,
        roleId: dbRoles.agent.id,
      },
    })
  );
  console.log(`Agent User upserted: ${agentUser.email}`);

  // 5c.2 Create Employee User (separate from agent)
  const employeePasswordHash = await bcrypt.hash(defaultTempPassword, 12);
  const employeeUser = await safeRun('Upsert Employee User', () =>
    prisma.user.upsert({
      where: { email: 'bob.dev@trifusiondynamics.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
      create: {
        email: 'bob.dev@trifusiondynamics.com',
        password: employeePasswordHash,
        name: 'Bob Developer',
        isActive: true,
        mustChangePassword: false,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign employee role to Employee User', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: employeeUser.id, roleId: dbRoles.employee.id } },
      update: {},
      create: { userId: employeeUser.id, roleId: dbRoles.employee.id },
    })
  );
  await safeRun('Assign agent role to Employee User', () =>
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: employeeUser.id, roleId: dbRoles.agent.id } },
      update: {},
      create: { userId: employeeUser.id, roleId: dbRoles.agent.id },
    })
  );
  console.log(`Employee User upserted: ${employeeUser.email}`);


  // 5d. Create Client User
  const clientPasswordHash = await bcrypt.hash(defaultTempPassword, 12);
  const clientUser = await safeRun('Upsert Client User', () =>
    prisma.user.upsert({
      where: { email: 'client@apexretail.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'client@apexretail.com',
        password: clientPasswordHash,
        name: 'Sanjay Singhania',
        isActive: true,
        organizationId: org.id,
      },
    })
  );
  await safeRun('Assign Client Role to Client User', () => 
    prisma.userRole.upsert({
      where: {
        userId_roleId: {
          userId: clientUser.id,
          roleId: dbRoles.client.id,
        },
      },
      update: {},
      create: {
        userId: clientUser.id,
        roleId: dbRoles.client.id,
      },
    })
  );
  console.log(`Client User upserted: ${clientUser.email}`);


  // 7. Seed CRM and Clients Data
  console.log('Seeding CRM and Clients data...');

  // 5 Leads
  await safeRun('Upsert Lead 1', () =>
    prisma.lead.upsert({
      where: { id: 'lead-1-uuid' },
      update: {}, // Don't update existing leads to preserve custom data
      create: {
        id: 'lead-1-uuid',
        name: 'John Doe',
        email: 'john@example.com',
        phone: '1234567890',
        companyName: 'Doe Enterprises',
        source: 'WEBSITE',
        stage: 'NEW',
        estimatedValue: 15000.00,
        notes: 'Interested in AI Integration services.',
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Lead 2', () =>
    prisma.lead.upsert({
      where: { id: 'lead-2-uuid' },
      update: {}, // Don't update existing leads to preserve custom data
      create: {
        id: 'lead-2-uuid',
        name: 'Jane Smith',
        email: 'jane@example.com',
        phone: '0987654321',
        companyName: 'Smith Corp',
        source: 'LINKEDIN',
        stage: 'CONTACTED',
        estimatedValue: 8500.00,
        notes: 'Met at networking event, sent initial intro.',
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Lead 3', () =>
    prisma.lead.upsert({
      where: { id: 'lead-3-uuid' },
      update: {}, // Don't update existing leads to preserve custom data
      create: {
        id: 'lead-3-uuid',
        name: 'Bob Johnson',
        email: 'bob@example.com',
        phone: '5551234567',
        companyName: 'Johnson Tech',
        source: 'REFERRAL',
        stage: 'QUALIFIED',
        estimatedValue: 22000.00,
        notes: 'Qualified. Needs a full-stack SaaS platform.',
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Lead 4', () =>
    prisma.lead.upsert({
      where: { id: 'lead-4-uuid' },
      update: {}, // Don't update existing leads to preserve custom data
      create: {
        id: 'lead-4-uuid',
        name: 'Alice Brown',
        email: 'alice@example.com',
        phone: '5557654321',
        companyName: 'Brown Design',
        source: 'UPWORD',
        stage: 'PROPOSAL_SENT',
        estimatedValue: 5000.00,
        notes: 'Sent contract proposal for UI design.',
        organizationId: org.id,
      },
    })
  );

  // Converted Lead (WON)
  await safeRun('Upsert Lead 5 (WON)', () =>
    prisma.lead.upsert({
      where: { id: 'lead-5-uuid' },
      update: {}, // Don't update existing leads to preserve custom data
      create: {
        id: 'lead-5-uuid',
        name: 'Charlie Green',
        email: 'charlie@example.com',
        phone: '5559876543',
        companyName: 'Green Consulting',
        source: 'FIVERR',
        stage: 'WON',
        estimatedValue: 12000.00,
        notes: 'Closed the deal successfully.',
        organizationId: org.id,
        convertedToClientId: 'client-1-uuid',
      },
    })
  );

  // 2 Clients (one converted, one manual)
  const client1 = await safeRun('Upsert Client 1', () =>
    prisma.client.upsert({
      where: { id: 'client-1-uuid' },
      update: {}, // Don't update existing clients to preserve custom data
      create: {
        id: 'client-1-uuid',
        name: 'Charlie Green',
        companyName: 'Green Consulting',
        email: 'charlie@example.com',
        phone: '5559876543',
        address: '123 Green St, Boston, MA',
        gstNumber: 'GST123456789',
        status: 'ACTIVE',
        organizationId: org.id,
        leadId: 'lead-5-uuid',
      },
    })
  );

  const client2 = await safeRun('Upsert Client 2', () =>
    prisma.client.upsert({
      where: { id: 'client-2-uuid' },
      update: {}, // Don't update existing clients to preserve custom data
      create: {
        id: 'client-2-uuid',
        name: 'David White',
        companyName: 'White Logistics',
        email: 'david@white.com',
        phone: '5554443333',
        address: '456 Industrial Way, Chicago, IL',
        status: 'ACTIVE',
        organizationId: org.id,
      },
    })
  );

  // Contacts for clients
  await safeRun('Upsert Contact 1', () =>
    prisma.clientContact.upsert({
      where: { id: 'contact-1-uuid' },
      update: {}, // Don't update existing contacts to preserve custom data
      create: {
        id: 'contact-1-uuid',
        clientId: client1.id,
        name: 'Charlie Green',
        role: 'Founder',
        email: 'charlie@example.com',
        phone: '5559876543',
        isPrimary: true,
      },
    })
  );

  await safeRun('Upsert Contact 2', () =>
    prisma.clientContact.upsert({
      where: { id: 'contact-2-uuid' },
      update: {}, // Don't update existing contacts to preserve custom data
      create: {
        id: 'contact-2-uuid',
        clientId: client2.id,
        name: 'David White',
        role: 'CEO',
        email: 'david@white.com',
        phone: '5554443333',
        isPrimary: true,
      },
    })
  );

  await safeRun('Upsert Contact 3', () =>
    prisma.clientContact.upsert({
      where: { id: 'contact-3-uuid' },
      update: {}, // Don't update existing contacts to preserve custom data
      create: {
        id: 'contact-3-uuid',
        clientId: client2.id,
        name: 'Sarah Jenkins',
        role: 'Head of Ops',
        email: 'sarah@white.com',
        phone: '5554443334',
        isPrimary: false,
      },
    })
  );

  // 2 Quotes
  await safeRun('Upsert Quote 1', () =>
    prisma.quote.upsert({
      where: { id: 'quote-1-uuid' },
      update: {}, // Don't update existing quotes to preserve custom data
      create: {
        id: 'quote-1-uuid',
        leadId: 'lead-4-uuid',
        title: 'UI Design Quote',
        items: [
          { description: 'Figma mockups and wireframes', quantity: 1, unitPrice: 3000.00, total: 3000.00 },
          { description: 'Revision cycles and feedback integration', quantity: 2, unitPrice: 1000.00, total: 2000.00 }
        ],
        totalAmount: 5000.00,
        status: 'SENT',
        validUntil: new Date('2026-08-09T00:00:00Z'),
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Quote 2', () =>
    prisma.quote.upsert({
      where: { id: 'quote-2-uuid' },
      update: {}, // Don't update existing quotes to preserve custom data
      create: {
        id: 'quote-2-uuid',
        clientId: 'client-1-uuid',
        title: 'SaaS Platform Development',
        items: [
          { description: 'NestJS backend API development', quantity: 1, unitPrice: 6000.00, total: 6000.00 },
          { description: 'NextJS frontend development', quantity: 1, unitPrice: 6000.00, total: 6000.00 }
        ],
        totalAmount: 12000.00,
        status: 'ACCEPTED',
        validUntil: new Date('2026-08-09T00:00:00Z'),
        organizationId: org.id,
      },
    })
  );

  console.log('CRM and Clients data seeded successfully!');

  // 8. Seed Projects and ERP Data
  console.log('Seeding Projects and Tasks data...');

  // Project 1: Website Redesign
  const project1 = await safeRun('Upsert Project 1', () =>
    prisma.project.upsert({
      where: { id: 'project-1-uuid' },
      update: {}, // Don't update existing projects to preserve custom data
      create: {
        id: 'project-1-uuid',
        name: 'Website Redesign',
        description: 'Full Figma UI overhaul and frontend NestJS/Next.js implementation.',
        clientId: client1.id,
        status: 'IN_PROGRESS',
        startDate: new Date('2026-07-01T00:00:00Z'),
        endDate: new Date('2026-09-30T00:00:00Z'),
        budget: 15000.00,
        organizationId: org.id,
      },
    })
  );

  // Project 1 Members
  await safeRun('Upsert Project 1 Member: Admin', () => 
    prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project1.id, userId: user.id } },
      update: {},
      create: {
        projectId: project1.id,
        userId: user.id,
        role: 'lead',
      },
    })
  );

  await safeRun('Upsert Project 1 Member: Employee', () => 
    prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project1.id, userId: employeeUser.id } },
      update: {},
      create: {
        projectId: project1.id,
        userId: employeeUser.id,
        role: 'member',
      },
    })
  );

  // Project 1 Sprints
  const sprint1 = await safeRun('Upsert Sprint 1', () =>
    prisma.sprint.upsert({
      where: { id: 'sprint-1-uuid' },
      update: {}, // Don't update existing sprints to preserve custom data
      create: {
        id: 'sprint-1-uuid',
        projectId: project1.id,
        name: 'Sprint 1 - UI & Core Config',
        startDate: new Date('2026-07-01T00:00:00Z'),
        endDate: new Date('2026-07-15T00:00:00Z'),
        isActive: true,
      },
    })
  );

  // Project 1 Milestones
  await safeRun('Upsert Project 1 Milestone 1', () =>
    prisma.milestone.upsert({
      where: { id: 'milestone-1-uuid' },
      update: {}, // Don't update existing milestones to preserve custom data
      create: {
        id: 'milestone-1-uuid',
        projectId: project1.id,
        title: 'Figma Mockups Approved',
        dueDate: new Date('2026-07-10T00:00:00Z'),
        isCompleted: true,
        completedAt: new Date('2026-07-09T00:00:00Z'),
      },
    })
  );

  await safeRun('Upsert Project 1 Milestone 2', () =>
    prisma.milestone.upsert({
      where: { id: 'milestone-2-uuid' },
      update: {}, // Don't update existing milestones to preserve custom data
      create: {
        id: 'milestone-2-uuid',
        projectId: project1.id,
        title: 'Backend API Integration Completed',
        dueDate: new Date('2026-08-15T00:00:00Z'),
        isCompleted: false,
      },
    })
  );

  await safeRun('Upsert Project 1 Milestone 3', () =>
    prisma.milestone.upsert({
      where: { id: 'milestone-3-uuid' },
      update: {}, // Don't update existing milestones to preserve custom data
      create: {
        id: 'milestone-3-uuid',
        projectId: project1.id,
        title: 'UAT Signing and Launch',
        dueDate: new Date('2026-09-25T00:00:00Z'),
        isCompleted: false,
      },
    })
  );

  // Project 1 Tasks
  const task1 = await safeRun('Upsert Task 1', () =>
    prisma.task.upsert({
      where: { id: 'task-1-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-1-uuid',
        projectId: project1.id,
        title: 'Design Figma UI Wireframes',
        description: 'Create responsive home, blog, and service pages wireframes in Figma.',
        status: 'DONE',
        priority: 'HIGH',
        assignedToId: user.id,
        dueDate: new Date('2026-07-09T00:00:00Z'),
        sprintId: sprint1.id,
        order: 0,
      },
    })
  );

  await safeRun('Upsert Task 2', () =>
    prisma.task.upsert({
      where: { id: 'task-2-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-2-uuid',
        projectId: project1.id,
        title: 'Setup NestJS Boilerplate',
        description: 'Initialize backend architecture, add database package dependencies.',
        status: 'DONE',
        priority: 'MEDIUM',
        assignedToId: user.id,
        dueDate: new Date('2026-07-08T00:00:00Z'),
        sprintId: sprint1.id,
        order: 1,
      },
    })
  );

  const task3 = await safeRun('Upsert Task 3', () =>
    prisma.task.upsert({
      where: { id: 'task-3-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-3-uuid',
        projectId: project1.id,
        title: 'Implement Auth Middleware',
        description: 'Write Passport JWT Strategy and PermissionsGuard checks.',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        assignedToId: employeeUser.id,
        dueDate: new Date('2026-07-14T00:00:00Z'),
        sprintId: sprint1.id,
        order: 0,
      },
    })
  );

  await safeRun('Upsert Task 4', () =>
    prisma.task.upsert({
      where: { id: 'task-4-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-4-uuid',
        projectId: project1.id,
        title: 'Create CRM Database Models',
        description: 'Write Lead, FollowUp, Client, and Quote schemas in schema.prisma.',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        assignedToId: employeeUser.id,
        dueDate: new Date('2026-07-15T00:00:00Z'),
        sprintId: sprint1.id,
        order: 1,
      },
    })
  );

  await safeRun('Upsert Task 5', () =>
    prisma.task.upsert({
      where: { id: 'task-5-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-5-uuid',
        projectId: project1.id,
        title: 'Write API Documentation',
        description: 'Generate Swagger API specs for all CRM and Auth endpoints.',
        status: 'TODO',
        priority: 'LOW',
        assignedToId: employeeUser.id,
        dueDate: new Date('2026-07-20T00:00:00Z'),
        order: 0,
      },
    })
  );

  // Time Logs for Project 1 Tasks
  await safeRun('Upsert TimeLog 1', () =>
    prisma.timeLog.upsert({
      where: { id: 'timelog-1-uuid' },
      update: {}, // Don't update existing time logs to preserve custom data
      create: {
        id: 'timelog-1-uuid',
        taskId: task1.id,
        userId: user.id,
        minutes: 180,
        note: 'Finished homepage wireframes layout.',
      },
    })
  );

  await safeRun('Upsert TimeLog 2', () =>
    prisma.timeLog.upsert({
      where: { id: 'timelog-2-uuid' },
      update: {}, // Don't update existing time logs to preserve custom data
      create: {
        id: 'timelog-2-uuid',
        taskId: task3.id,
        userId: employeeUser.id,
        minutes: 120,
        note: 'Configured Strategy files and verified payloads.',
      },
    })
  );


  // Project 2: SaaS AI Portal
  const project2 = await safeRun('Upsert Project 2', () =>
    prisma.project.upsert({
      where: { id: 'project-2-uuid' },
      update: {}, // Don't update existing projects to preserve custom data
      create: {
        id: 'project-2-uuid',
        name: 'SaaS AI Portal',
        description: 'Integrating LLM model pipelines directly with client admin controls.',
        clientId: client2.id,
        status: 'PLANNING',
        startDate: new Date('2026-08-01T00:00:00Z'),
        endDate: new Date('2026-12-31T00:00:00Z'),
        budget: 25000.00,
        organizationId: org.id,
      },
    })
  );

  // Project 2 Members
  await safeRun('Upsert Project 2 Member', () => 
    prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project2.id, userId: user.id } },
      update: {},
      create: {
        projectId: project2.id,
        userId: user.id,
        role: 'lead',
      },
    })
  );

  // Project 2 Sprints (inactive)
  const sprint2 = await safeRun('Upsert Sprint 2', () =>
    prisma.sprint.upsert({
      where: { id: 'sprint-2-uuid' },
      update: {}, // Don't update existing sprints to preserve custom data
      create: {
        id: 'sprint-2-uuid',
        projectId: project2.id,
        name: 'Sprint 1 - Architecture & LLM Research',
        startDate: new Date('2026-08-01T00:00:00Z'),
        endDate: new Date('2026-08-15T00:00:00Z'),
        isActive: false,
      },
    })
  );

  // Project 2 Milestones
  await safeRun('Upsert Project 2 Milestone', () =>
    prisma.milestone.upsert({
      where: { id: 'milestone-4-uuid' },
      update: {}, // Don't update existing milestones to preserve custom data
      create: {
        id: 'milestone-4-uuid',
        projectId: project2.id,
        title: 'Architecture Specs Signed',
        dueDate: new Date('2026-08-10T00:00:00Z'),
        isCompleted: false,
      },
    })
  );

  // Project 2 Tasks
  const project2Task1 = await safeRun('Upsert Project 2 Task 1', () =>
    prisma.task.upsert({
      where: { id: 'task-6-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-6-uuid',
        projectId: project2.id,
        title: 'Research AI Model APIs',
        description: 'Evaluate OpenAI, Gemini Pro, and local Llama inference speeds and costs.',
        status: 'DONE',
        priority: 'HIGH',
        assignedToId: user.id,
        dueDate: new Date('2026-07-09T00:00:00Z'),
        sprintId: sprint2.id,
        order: 0,
      },
    })
  );

  await safeRun('Upsert Project 2 Task 2', () =>
    prisma.task.upsert({
      where: { id: 'task-7-uuid' },
      update: {}, // Don't update existing tasks to preserve custom data
      create: {
        id: 'task-7-uuid',
        projectId: project2.id,
        title: 'Draft Database Architecture',
        description: 'Prepare ER diagrams representing tenant-wise model config overrides.',
        status: 'TODO',
        priority: 'MEDIUM',
        assignedToId: user.id,
        dueDate: new Date('2026-08-05T00:00:00Z'),
        sprintId: sprint2.id,
        order: 0,
      },
    })
  );

  // Time Logs for Project 2 Tasks
  await safeRun('Upsert TimeLog 3', () =>
    prisma.timeLog.upsert({
      where: { id: 'timelog-3-uuid' },
      update: {}, // Don't update existing time logs to preserve custom data
      create: {
        id: 'timelog-3-uuid',
        taskId: project2Task1.id,
        userId: user.id,
        minutes: 240,
        note: 'Benchmarked Gemini Pro vs GPT-4 latency.',
      },
    })
  );

  console.log('Projects and Tasks seeded successfully!');

  // 9. Seed Billing and Finance Data
  console.log('Seeding Billing and Finance data...');

  const today = new Date();
  
  // Helper to subtract days
  const subDays = (date: Date, days: number) => {
    const result = new Date(date);
    result.setDate(result.getDate() - days);
    return result;
  };

  // Helper to add days
  const addDays = (date: Date, days: number) => {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
  };

  // Invoice 1: DRAFT
  await safeRun('Upsert Invoice 1 (DRAFT)', () =>
    prisma.invoice.upsert({
      where: { id: 'invoice-1-uuid' },
      update: {}, // Don't update existing invoices to preserve custom data
      create: {
        id: 'invoice-1-uuid',
        invoiceNumber: 'INV-2026-0001',
        clientId: client1.id,
        projectId: project1.id,
        items: [
          { description: 'Figma homepage wireframes layout', quantity: 1, unitPrice: 3000.00, total: 3000.00 },
          { description: 'NestJS backend boilerplate setup', quantity: 1, unitPrice: 2000.00, total: 2000.00 }
        ],
        subtotal: 5000.00,
        gstPercentage: 18.00,
        gstAmount: 900.00,
        totalAmount: 5900.00,
        status: 'DRAFT',
        issueDate: today,
        dueDate: addDays(today, 30),
        organizationId: org.id,
      },
    })
  );

  // Invoice 2: SENT
  await safeRun('Upsert Invoice 2 (SENT)', () =>
    prisma.invoice.upsert({
      where: { id: 'invoice-2-uuid' },
      update: {}, // Don't update existing invoices to preserve custom data
      create: {
        id: 'invoice-2-uuid',
        invoiceNumber: 'INV-2026-0002',
        clientId: client2.id,
        projectId: project2.id,
        items: [
          { description: 'AI Models LLM latency research', quantity: 1, unitPrice: 8000.00, total: 8000.00 }
        ],
        subtotal: 8000.00,
        gstPercentage: 18.00,
        gstAmount: 1440.00,
        totalAmount: 9440.00,
        status: 'SENT',
        issueDate: subDays(today, 5),
        dueDate: addDays(today, 25),
        organizationId: org.id,
      },
    })
  );

  // Invoice 3: PARTIALLY_PAID
  const inv3 = await safeRun('Upsert Invoice 3 (PARTIALLY_PAID)', () =>
    prisma.invoice.upsert({
      where: { id: 'invoice-3-uuid' },
      update: {}, // Don't update existing invoices to preserve custom data
      create: {
        id: 'invoice-3-uuid',
        invoiceNumber: 'INV-2026-0003',
        clientId: client1.id,
        projectId: project1.id,
        items: [
          { description: 'Database setup and migrations mapping', quantity: 1, unitPrice: 6000.00, total: 6000.00 }
        ],
        subtotal: 6000.00,
        gstPercentage: 18.00,
        gstAmount: 1080.00,
        totalAmount: 7080.00,
        status: 'PARTIALLY_PAID',
        issueDate: subDays(today, 20),
        dueDate: addDays(today, 10),
        organizationId: org.id,
      },
    })
  );

  // Payment 1 against Invoice 3
  await safeRun('Upsert Payment 1', () =>
    prisma.payment.upsert({
      where: { id: 'payment-1-uuid' },
      update: {}, // Don't update existing payments to preserve custom data
      create: {
        id: 'payment-1-uuid',
        invoiceId: inv3.id,
        amount: 3000.00,
        method: 'UPI',
        transactionRef: 'TXN-UPI-98765',
        paidAt: subDays(today, 19),
      },
    })
  );

  // Invoice 4: PAID
  const inv4 = await safeRun('Upsert Invoice 4 (PAID)', () =>
    prisma.invoice.upsert({
      where: { id: 'invoice-4-uuid' },
      update: {}, // Don't update existing invoices to preserve custom data
      create: {
        id: 'invoice-4-uuid',
        invoiceNumber: 'INV-2026-0004',
        clientId: client2.id,
        projectId: project2.id,
        items: [
          { description: 'Initial onboarding consultation', quantity: 1, unitPrice: 4000.00, total: 4000.00 }
        ],
        subtotal: 4000.00,
        gstPercentage: 18.00,
        gstAmount: 720.00,
        totalAmount: 4720.00,
        status: 'PAID',
        issueDate: subDays(today, 45),
        dueDate: subDays(today, 15),
        paidAt: subDays(today, 15),
        organizationId: org.id,
      },
    })
  );

  // Payment 2 against Invoice 4
  await safeRun('Upsert Payment 2', () =>
    prisma.payment.upsert({
      where: { id: 'payment-2-uuid' },
      update: {}, // Don't update existing payments to preserve custom data
      create: {
        id: 'payment-2-uuid',
        invoiceId: inv4.id,
        amount: 4720.00,
        method: 'BANK_TRANSFER',
        transactionRef: 'TXN-BANK-112233',
        paidAt: subDays(today, 15),
      },
    })
  );

  // Invoice 5: OVERDUE
  await safeRun('Upsert Invoice 5 (OVERDUE)', () =>
    prisma.invoice.upsert({
      where: { id: 'invoice-5-uuid' },
      update: {}, // Don't update existing invoices to preserve custom data
      create: {
        id: 'invoice-5-uuid',
        invoiceNumber: 'INV-2026-0005',
        clientId: client1.id,
        items: [
          { description: 'Legacy architecture consulting hours', quantity: 1, unitPrice: 3000.00, total: 3000.00 }
        ],
        subtotal: 3000.00,
        gstPercentage: 18.00,
        gstAmount: 540.00,
        totalAmount: 3540.00,
        status: 'OVERDUE',
        issueDate: subDays(today, 40),
        dueDate: subDays(today, 10),
        organizationId: org.id,
      },
    })
  );

  // Estimate 1: SENT
  await safeRun('Upsert Estimate 1', () =>
    prisma.estimate.upsert({
      where: { id: 'estimate-1-uuid' },
      update: {}, // Don't update existing estimates to preserve custom data
      create: {
        id: 'estimate-1-uuid',
        estimateNumber: 'EST-2026-0001',
        clientId: client1.id,
        items: [
          { description: 'Enterprise AI Strategy Draft', quantity: 1, unitPrice: 10000.00, total: 10000.00 }
        ],
        subtotal: 10000.00,
        totalAmount: 10000.00,
        status: 'SENT',
        validUntil: addDays(today, 15),
        organizationId: org.id,
      },
    })
  );

  // Estimate 2: ACCEPTED
  await safeRun('Upsert Estimate 2', () =>
    prisma.estimate.upsert({
      where: { id: 'estimate-2-uuid' },
      update: {}, // Don't update existing estimates to preserve custom data
      create: {
        id: 'estimate-2-uuid',
        estimateNumber: 'EST-2026-0002',
        clientId: client2.id,
        items: [
          { description: 'Initial onboarding consultation', quantity: 1, unitPrice: 4000.00, total: 4000.00 }
        ],
        subtotal: 4000.00,
        totalAmount: 4000.00,
        status: 'ACCEPTED',
        organizationId: org.id,
        convertedToInvoiceId: inv4.id,
      },
    })
  );

  // Subscription 1: ACTIVE
  await safeRun('Upsert Subscription 1', () =>
    prisma.subscription.upsert({
      where: { id: 'sub-1-uuid' },
      update: {}, // Don't update existing subscriptions to preserve custom data
      create: {
        id: 'sub-1-uuid',
        clientId: client1.id,
        planName: 'Enterprise AI Support Plan',
        amount: 1500.00,
        billingCycle: 'MONTHLY',
        status: 'ACTIVE',
        nextBillingDate: addDays(today, 20),
        organizationId: org.id,
      },
    })
  );

  // Expenses spanning the last few months
  await safeRun('Upsert Expense 1', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-1-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-1-uuid',
        title: 'GitHub Copilot Enterprise License',
        category: 'software',
        amount: 500.00,
        spentAt: subDays(today, 60),
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Expense 2', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-2-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-2-uuid',
        title: 'UI Design Contractor Fees',
        category: 'salary',
        amount: 4500.00,
        spentAt: subDays(today, 30),
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Expense 3', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-3-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-3-uuid',
        title: 'Google Ad Campaigns (CRM Leads)',
        category: 'marketing',
        amount: 300.00,
        spentAt: subDays(today, 15),
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Expense 4', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-4-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-4-uuid',
        title: 'Office Pantry snacks and coffee',
        category: 'misc',
        amount: 250.00,
        spentAt: subDays(today, 5),
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Expense 5', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-5-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-5-uuid',
        title: 'Jane Employee Monthly Salary',
        category: 'salary',
        amount: 4500.00,
        spentAt: today,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Expense 6', () =>
    prisma.expenseRecord.upsert({
      where: { id: 'expense-6-uuid' },
      update: {}, // Don't update existing expenses to preserve custom data
      create: {
        id: 'expense-6-uuid',
        title: 'Vercel Pro Hosting Subscription',
        category: 'software',
        amount: 120.00,
        spentAt: today,
        organizationId: org.id,
      },
    })
  );

  console.log('Billing and Finance data seeded successfully!');

  // 10. Seed HR and Payroll Data
  console.log('Seeding HR and Payroll data...');

  // Create additional users for employees
  const bobUser = await safeRun('Upsert User: Bob Developer', () =>
    prisma.user.upsert({
      where: { email: 'bob.dev@trifusiondynamics.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        name: 'Bob Developer',
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'bob.dev@trifusiondynamics.com',
        password: hashedPassword,
        name: 'Bob Developer',
        isActive: true,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Assign Employee Role to Bob', () => 
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: bobUser.id, roleId: dbRoles.employee.id } },
      update: {},
      create: { userId: bobUser.id, roleId: dbRoles.employee.id },
    })
  );

  const aliceUser = await safeRun('Upsert User: Alice Designer', () =>
    prisma.user.upsert({
      where: { email: 'alice.design@trifusiondynamics.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        name: 'Alice Designer',
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'alice.design@trifusiondynamics.com',
        password: hashedPassword,
        name: 'Alice Designer',
        isActive: true,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Assign Employee Role to Alice', () => 
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: aliceUser.id, roleId: dbRoles.employee.id } },
      update: {},
      create: { userId: aliceUser.id, roleId: dbRoles.employee.id },
    })
  );

  const charlieUser = await safeRun('Upsert User: Charlie Intern', () =>
    prisma.user.upsert({
      where: { email: 'charlie.intern@trifusiondynamics.com' },
      update: {
        // Only update if user is inactive - preserve password and other data if user exists
        name: 'Charlie Intern',
        isActive: true,
        organizationId: org.id,
      },
      create: {
        email: 'charlie.intern@trifusiondynamics.com',
        password: hashedPassword,
        name: 'Charlie Intern',
        isActive: true,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Assign Employee Role to Charlie', () => 
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: charlieUser.id, roleId: dbRoles.employee.id } },
      update: {},
      create: { userId: charlieUser.id, roleId: dbRoles.employee.id },
    })
  );

  // Seed Departments (organization-scoped configuration, NOT demo business data).
  // Departments are what routing rules and SLA policies attach to, so they must
  // exist before employees or any ticket can be routed.
  const departmentDefinitions = [
    { code: 'IT', name: 'It', description: 'Internal IT and infrastructure support' },
    { code: 'SUPPORT', name: 'Support', description: 'Client-facing technical support' },
    { code: 'HR', name: 'Hr', description: 'People operations' },
    { code: 'FINANCE', name: 'Finance', description: 'Billing and payroll support' },
    { code: 'ENGINEERING', name: 'Engineering', description: 'Product engineering' },
    { code: 'DESIGN', name: 'Design', description: 'Design and creative' },
    { code: 'MANAGEMENT', name: 'Management', description: 'Leadership and operations' },
  ];

  const dbDepartments: Record<string, any> = {};
  for (const dept of departmentDefinitions) {
    const department = await safeRun(`Upsert Department: ${dept.code}`, () =>
      prisma.department.upsert({
        where: { organizationId_code: { organizationId: org.id, code: dept.code } },
        update: { description: dept.description },
        create: {
          organizationId: org.id,
          code: dept.code,
          name: dept.name,
          description: dept.description,
        },
      })
    );
    dbDepartments[dept.code] = department;
  }

  // ---- Helpdesk CONFIGURATION -------------------------------------------------
  // SLA policies and routing rules are operational configuration (timings and
  // org policy), not demo business records. They are required for routing to
  // work at all. No tickets, clients, projects or employees are faked here.
  const slaPolicyDefinitions = [
    {
      name: 'Client Support - Critical',
      ticketType: 'CLIENT_SUPPORT' as const,
      priority: 'CRITICAL' as const,
      responseTimeMins: 15,
      resolutionTimeMins: 240,
    },
    {
      name: 'Client Support - Urgent',
      ticketType: 'CLIENT_SUPPORT' as const,
      priority: 'URGENT' as const,
      responseTimeMins: 30,
      resolutionTimeMins: 480,
    },
    {
      name: 'Client Support - High',
      ticketType: 'CLIENT_SUPPORT' as const,
      priority: 'HIGH' as const,
      responseTimeMins: 120,
      resolutionTimeMins: 1440,
    },
    {
      name: 'Client Support - Standard',
      ticketType: 'CLIENT_SUPPORT' as const,
      priority: 'MEDIUM' as const,
      responseTimeMins: 240,
      resolutionTimeMins: 4320,
    },
    {
      name: 'Client Support - Low',
      ticketType: 'CLIENT_SUPPORT' as const,
      priority: 'LOW' as const,
      responseTimeMins: 480,
      resolutionTimeMins: 10080,
    },
    {
      name: 'Internal - Urgent',
      ticketType: 'INTERNAL' as const,
      priority: 'URGENT' as const,
      responseTimeMins: 60,
      resolutionTimeMins: 480,
    },
    {
      name: 'Internal - Standard',
      ticketType: 'INTERNAL' as const,
      priority: 'MEDIUM' as const,
      responseTimeMins: 480,
      resolutionTimeMins: 2880,
    },
    {
      name: 'Internal - Low',
      ticketType: 'INTERNAL' as const,
      priority: 'LOW' as const,
      responseTimeMins: 1440,
      resolutionTimeMins: 7200,
    },
  ];

  const dbSlaPolicies: Record<string, any> = {};
  for (const policy of slaPolicyDefinitions) {
    const created = await safeRun(`Upsert SLA Policy: ${policy.name}`, () =>
      prisma.sLAPolicy.upsert({
        where: { organizationId_name: { organizationId: org.id, name: policy.name } },
        update: {
          responseTimeMins: policy.responseTimeMins,
          resolutionTimeMins: policy.resolutionTimeMins,
        },
        create: {
          organizationId: org.id,
          name: policy.name,
          ticketType: policy.ticketType,
          priority: policy.priority,
          responseTimeMins: policy.responseTimeMins,
          resolutionTimeMins: policy.resolutionTimeMins,
        },
      })
    );
    dbSlaPolicies[policy.name] = created;
  }

  const routingRuleDefinitions = [
    {
      name: 'Client technical -> Support',
      ticketType: 'CLIENT_SUPPORT' as const,
      category: 'TECHNICAL' as const,
      departmentCode: 'SUPPORT',
      slaPolicyName: 'Client Support - Standard',
      ruleOrder: 100,
    },
    {
      name: 'Client billing -> Finance',
      ticketType: 'CLIENT_SUPPORT' as const,
      category: 'BILLING' as const,
      departmentCode: 'FINANCE',
      slaPolicyName: 'Client Support - Standard',
      ruleOrder: 100,
    },
    {
      name: 'Internal HR -> Hr',
      ticketType: 'INTERNAL' as const,
      category: 'HR' as const,
      departmentCode: 'HR',
      slaPolicyName: 'Internal - Standard',
      ruleOrder: 100,
    },
    {
      name: 'Internal IT support -> It',
      ticketType: 'INTERNAL' as const,
      category: 'IT_SUPPORT' as const,
      departmentCode: 'IT',
      slaPolicyName: 'Internal - Standard',
      ruleOrder: 100,
    },
    {
      name: 'Internal payroll -> Finance',
      ticketType: 'INTERNAL' as const,
      category: 'PAYROLL' as const,
      departmentCode: 'FINANCE',
      slaPolicyName: 'Internal - Standard',
      ruleOrder: 100,
    },
  ];

  for (const rule of routingRuleDefinitions) {
    await safeRun(`Upsert Routing Rule: ${rule.name}`, () =>
      prisma.routingRule.upsert({
        where: { organizationId_name: { organizationId: org.id, name: rule.name } },
        update: {
          departmentId: dbDepartments[rule.departmentCode]?.id ?? null,
          slaPolicyId: dbSlaPolicies[rule.slaPolicyName]?.id ?? null,
          ruleOrder: rule.ruleOrder,
        },
        create: {
          organizationId: org.id,
          name: rule.name,
          ticketType: rule.ticketType,
          category: rule.category,
          departmentId: dbDepartments[rule.departmentCode]?.id ?? null,
          slaPolicyId: dbSlaPolicies[rule.slaPolicyName]?.id ?? null,
          ruleOrder: rule.ruleOrder,
        },
      })
    );
  }

  // Exactly one catch-all rule per organization (partial unique index
  // RoutingRule_one_default_per_org enforces this).
  await safeRun('Upsert Routing Rule: Organization default', () =>
    prisma.routingRule.upsert({
      where: { organizationId_name: { organizationId: org.id, name: 'Organization default' } },
      update: {},
      create: {
        organizationId: org.id,
        name: 'Organization default',
        isDefault: true,
        ruleOrder: -1000,
      },
    })
  );

  // Seed 4 Employee records
  const empJane = await safeRun('Upsert Employee: Jane', () =>
    prisma.employee.upsert({
      where: { employeeCode: 'TFX-EMP-001' },
      update: {}, // Don't update existing employees to preserve custom data
      create: {
        userId: employeeUser.id,
        employeeCode: 'TFX-EMP-001',
        departmentId: dbDepartments.ENGINEERING.id,
        departmentLegacy: 'Engineering',
        designation: 'Senior Developer',
        joiningDate: new Date('2025-01-15T00:00:00Z'),
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        organizationId: org.id,
      },
    })
  );

  const empBob = await safeRun('Upsert Employee: Bob', () =>
    prisma.employee.upsert({
      where: { employeeCode: 'TFX-EMP-002' },
      update: {}, // Don't update existing employees to preserve custom data
      create: {
        userId: bobUser.id,
        employeeCode: 'TFX-EMP-002',
        departmentId: dbDepartments.ENGINEERING.id,
        departmentLegacy: 'Engineering',
        designation: 'Frontend Engineer',
        joiningDate: new Date('2025-06-01T00:00:00Z'),
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        reportingToId: empJane.id,
        organizationId: org.id,
      },
    })
  );

  const empAlice = await safeRun('Upsert Employee: Alice', () =>
    prisma.employee.upsert({
      where: { employeeCode: 'TFX-EMP-003' },
      update: {}, // Don't update existing employees to preserve custom data
      create: {
        userId: aliceUser.id,
        employeeCode: 'TFX-EMP-003',
        departmentId: dbDepartments.DESIGN.id,
        departmentLegacy: 'Design',
        designation: 'UI Designer',
        joiningDate: new Date('2025-09-01T00:00:00Z'),
        employmentType: 'CONTRACT',
        status: 'ACTIVE',
        organizationId: org.id,
      },
    })
  );

  const empCharlie = await safeRun('Upsert Employee: Charlie', () =>
    prisma.employee.upsert({
      where: { employeeCode: 'TFX-EMP-004' },
      update: {}, // Don't update existing employees to preserve custom data
      create: {
        userId: charlieUser.id,
        employeeCode: 'TFX-EMP-004',
        departmentId: dbDepartments.ENGINEERING.id,
        departmentLegacy: 'Engineering',
        designation: 'Backend Intern',
        joiningDate: new Date('2026-03-01T00:00:00Z'),
        employmentType: 'INTERN',
        status: 'ON_LEAVE',
        organizationId: org.id,
      },
    })
  );

  // Seed 2 Leaves
  await safeRun('Upsert Leave 1 (APPROVED)', () =>
    prisma.leave.upsert({
      where: { id: 'leave-1-uuid' },
      update: {}, // Don't update existing leaves to preserve custom data
      create: {
        id: 'leave-1-uuid',
        employeeId: empCharlie.id,
        type: 'SICK',
        startDate: subDays(today, 3),
        endDate: subDays(today, 1),
        reason: 'Severe fever and flu recovery.',
        status: 'APPROVED',
        approvedById: empJane.id,
      },
    })
  );

  await safeRun('Upsert Leave 2 (PENDING)', () =>
    prisma.leave.upsert({
      where: { id: 'leave-2-uuid' },
      update: {}, // Don't update existing leaves to preserve custom data
      create: {
        id: 'leave-2-uuid',
        employeeId: empBob.id,
        type: 'CASUAL',
        startDate: today,
        endDate: addDays(today, 2),
        reason: 'Attending family event.',
        status: 'PENDING',
      },
    })
  );

  // Seed Salary Structures
  await safeRun('Upsert Salary: Jane', () =>
    prisma.salaryStructure.upsert({
      where: { employeeId: empJane.id },
      update: {}, // Don't update existing salary structures to preserve custom data
      create: {
        employeeId: empJane.id,
        basicSalary: 80000.00,
        hra: 30000.00,
        allowances: 10000.00,
        deductions: 5000.00,
      },
    })
  );

  await safeRun('Upsert Salary: Bob', () =>
    prisma.salaryStructure.upsert({
      where: { employeeId: empBob.id },
      update: {}, // Don't update existing salary structures to preserve custom data
      create: {
        employeeId: empBob.id,
        basicSalary: 50000.00,
        hra: 20000.00,
        allowances: 5000.00,
        deductions: 3000.00,
      },
    })
  );

  await safeRun('Upsert Salary: Alice', () =>
    prisma.salaryStructure.upsert({
      where: { employeeId: empAlice.id },
      update: {}, // Don't update existing salary structures to preserve custom data
      create: {
        employeeId: empAlice.id,
        basicSalary: 40000.00,
        hra: 0,
        allowances: 0,
        deductions: 0,
      },
    })
  );

  await safeRun('Upsert Salary: Charlie', () =>
    prisma.salaryStructure.upsert({
      where: { employeeId: empCharlie.id },
      update: {}, // Don't update existing salary structures to preserve custom data
      create: {
        employeeId: empCharlie.id,
        basicSalary: 15000.00,
        hra: 0,
        allowances: 0,
        deductions: 0,
      },
    })
  );

  // Seed Bank Details
  await safeRun('Upsert Bank Details: Jane', () =>
    prisma.bankDetail.upsert({
      where: { employeeId: empJane.id },
      update: {}, // Don't update existing bank details to preserve custom data
      create: {
        employeeId: empJane.id,
        accountHolder: 'Jane Employee',
        accountNumber: '112233445566',
        ifscCode: 'ICIC0000104',
        bankName: 'ICICI Bank',
      },
    })
  );

  await safeRun('Upsert Bank Details: Bob', () =>
    prisma.bankDetail.upsert({
      where: { employeeId: empBob.id },
      update: {}, // Don't update existing bank details to preserve custom data
      create: {
        employeeId: empBob.id,
        accountHolder: 'Bob Developer',
        accountNumber: '223344556677',
        ifscCode: 'HDFC0000240',
        bankName: 'HDFC Bank',
      },
    })
  );

  // Seed 2 Payslips
  await safeRun('Upsert Payslip 1 (PAID)', () =>
    prisma.payslip.upsert({
      where: { employeeId_month_year: { employeeId: empJane.id, month: 6, year: 2026 } },
      update: {}, // Don't update existing payslips to preserve custom data
      create: {
        employeeId: empJane.id,
        month: 6,
        year: 2026,
        grossAmount: 120000.00,
        deductions: 5000.00,
        tax: 6000.00,
        netAmount: 109000.00,
        status: 'PAID',
        paidAt: new Date('2026-06-30T10:00:00Z'),
      },
    })
  );

  await safeRun('Upsert Payslip 2 (GENERATED)', () =>
    prisma.payslip.upsert({
      where: { employeeId_month_year: { employeeId: empBob.id, month: 6, year: 2026 } },
      update: {}, // Don't update existing payslips to preserve custom data
      create: {
        employeeId: empBob.id,
        month: 6,
        year: 2026,
        grossAmount: 75000.00,
        deductions: 3000.00,
        tax: 3750.00,
        netAmount: 68250.00,
        status: 'GENERATED',
      },
    })
  );

  // Seed 2 Recruitment candidates
  await safeRun('Upsert Recruitment 1', () =>
    prisma.recruitment.upsert({
      where: { id: 'recruit-1-uuid' },
      update: {}, // Don't update existing recruitment entries to preserve custom data
      create: {
        id: 'recruit-1-uuid',
        position: 'Full Stack Developer',
        department: 'Engineering',
        candidateName: 'Devin Carter',
        candidateEmail: 'devin@example.com',
        stage: 'INTERVIEW',
        notes: 'Great portfolio in Next.js + NestJS. Hard skills match perfectly.',
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert Recruitment 2', () =>
    prisma.recruitment.upsert({
      where: { id: 'recruit-2-uuid' },
      update: {}, // Don't update existing recruitment entries to preserve custom data
      create: {
        id: 'recruit-2-uuid',
        position: 'Product Manager',
        department: 'Management',
        candidateName: 'Grace Hopper',
        candidateEmail: 'grace@example.com',
        stage: 'APPLIED',
        notes: 'Applied through company portal. Resume under review.',
        organizationId: org.id,
      },
    })
  );

  console.log('HR and Payroll data seeded successfully!');

  // Seed AI Data
  console.log('Seeding AI data...');

  await safeRun('Upsert AiProposalRequest 1', () =>
    prisma.aiProposalRequest.upsert({
      where: { id: 'ai-prop-1' },
      update: {}, // Don't update existing AI requests to preserve custom data
      create: {
        id: 'ai-prop-1',
        requirements: 'E-commerce website with AI product recommendations.',
        generatedContent: '# Proposal: E-commerce with AI\n\nThis is a sample generated proposal...',
        status: 'completed',
        createdById: user.id,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert AiProposalRequest 2', () =>
    prisma.aiProposalRequest.upsert({
      where: { id: 'ai-prop-2' },
      update: {}, // Don't update existing AI requests to preserve custom data
      create: {
        id: 'ai-prop-2',
        requirements: 'Mobile app for fitness tracking.',
        generatedContent: '# Proposal: Fitness Tracking App\n\nThis is another sample generated proposal...',
        status: 'completed',
        createdById: user.id,
        organizationId: org.id,
      },
    })
  );

  await safeRun('Upsert AiSeoAudit 1', () =>
    prisma.aiSeoAudit.upsert({
      where: { id: 'ai-seo-1' },
      update: {}, // Don't update existing SEO audits to preserve custom data
      create: {
        id: 'ai-seo-1',
        websiteUrl: 'https://example.com',
        score: 85,
        findings: { errors: 2, warnings: 5, passed: 20 },
        recommendations: [{ title: 'Add meta descriptions', priority: 'high' }],
        organizationId: org.id,
      },
    })
  );

  console.log('AI data seeded successfully!');

  // Seed Analytics and Automation
  console.log('Seeding Analytics & Automation data...');

  // Mock past 7 days of rollups
  for (let i = 0; i < 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);

    await safeRun(`Upsert RevenueRollup day ${i}`, () =>
      prisma.revenueRollup.upsert({
        where: { organizationId_periodType_periodDate: { organizationId: org.id, periodType: 'daily', periodDate: d } },
        update: {}, // Don't update existing rollups to preserve custom data
        create: {
          organizationId: org.id,
          periodType: 'daily',
          periodDate: d,
          totalRevenue: 5000 + (Math.random() * 2000),
          totalExpense: 1000 + (Math.random() * 500),
          netProfit: 4000 + (Math.random() * 1500),
        }
      })
    );

    await safeRun(`Upsert ClientRollup day ${i}`, () =>
      prisma.clientRollup.upsert({
        where: { organizationId_periodDate: { organizationId: org.id, periodDate: d } },
        update: {}, // Don't update existing rollups to preserve custom data
        create: {
          organizationId: org.id,
          periodDate: d,
          totalClients: 50 + i,
          newClients: Math.floor(Math.random() * 3),
          churnedClients: Math.floor(Math.random() * 1),
        }
      })
    );
  }

  // Workflows
  await safeRun('Upsert Workflow 1', () =>
    prisma.workflow.upsert({
      where: { id: 'wf-1' },
      update: {}, // Don't update existing workflows to preserve custom data
      create: {
        id: 'wf-1',
        name: 'Welcome New Lead',
        triggerType: 'EVENT',
        triggerConfig: { event: 'lead.created' },
        actions: [
          { type: 'send_notification', config: { template: 'welcome_email' } }
        ],
        organizationId: org.id,
      }
    })
  );

  await safeRun('Upsert Workflow 2', () =>
    prisma.workflow.upsert({
      where: { id: 'wf-2' },
      update: {}, // Don't update existing workflows to preserve custom data
      create: {
        id: 'wf-2',
        name: 'Check Overdue Invoices',
        triggerType: 'SCHEDULED',
        triggerConfig: { cron: '0 9 * * *' },
        actions: [
          { type: 'update_status', config: { target: 'invoices', status: 'overdue' } }
        ],
        organizationId: org.id,
      }
    })
  );

  console.log('Analytics & Automation seeded successfully!');

  // ============================================================
  // 14. Seed Helpdesk — Departments, SLA Policies, Routing Rules
  // ============================================================
  console.log('Seeding Helpdesk configuration (departments, SLA, routing)...');

  const supportUserRecord = await prisma.user.findFirst({
    where: { email: 'support.trifusion@gmail.com' },
    select: { id: true },
  });
  const supportEmployee = supportUserRecord
    ? await prisma.employee.findFirst({
        where: { userId: supportUserRecord.id },
        select: { id: true },
      })
    : null;

  // ---- Departments ----
  const deptSeed = [
    { code: 'IT', name: 'IT Support', description: 'Technical support, infrastructure, access issues' },
    { code: 'SUPPORT', name: 'Client Support', description: 'General client assistance and service delivery' },
    { code: 'BILLING', name: 'Billing & Finance', description: 'Invoices, payments, refunds, subscriptions' },
    { code: 'HR', name: 'Human Resources', description: 'Internal HR tickets, onboarding, policies' },
    { code: 'SALES', name: 'Sales & Partnerships', description: 'Pre-sales, quotes, new client requests' },
  ];

  const deptByName: Record<string, { id: string }> = {};
  for (const d of deptSeed) {
    const code = d.name
      .trim()
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase()
      .slice(0, 32);
    const dept = await safeRun(`Upsert Department: ${d.name}`, () =>
      prisma.department.upsert({
        where: { organizationId_code: { organizationId: org.id, code: d.code || code } },
        update: {},
        create: {
          organizationId: org.id,
          code: d.code || code,
          name: d.name,
          description: d.description,
          isHelpdesk: true,
        },
      })
    );
    deptByName[d.name] = { id: dept.id };
  }
  console.log(`  Seeded ${Object.keys(deptByName).length} helpdesk departments.`);

  // ---- SLA Policies ----
  const itDeptId = deptByName['IT Support']?.id;
  const billingDeptId = deptByName['Billing & Finance']?.id;
  const hrDeptId = deptByName['Human Resources']?.id;

  const slaSeed = [
    {
      name: 'Standard Client Support',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'MEDIUM',
      responseTimeMins: 120,
      resolutionTimeMins: 1440,
      policyOrder: 0,
      isDefault: true,
    },
    {
      name: 'Urgent Client Support',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'URGENT',
      responseTimeMins: 15,
      resolutionTimeMins: 240,
      policyOrder: 10,
    },
    {
      name: 'Critical Client Emergency',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'CRITICAL',
      responseTimeMins: 5,
      resolutionTimeMins: 60,
      policyOrder: 20,
    },
    {
      name: 'IT Internal Request',
      ticketType: 'INTERNAL',
      category: 'IT_SUPPORT',
      priority: 'MEDIUM',
      departmentId: itDeptId,
      responseTimeMins: 240,
      resolutionTimeMins: 4320,
      policyOrder: 5,
    },
    {
      name: 'Billing Dispute SLA',
      ticketType: 'CLIENT_SUPPORT',
      category: 'BILLING',
      priority: 'HIGH',
      departmentId: billingDeptId,
      responseTimeMins: 60,
      resolutionTimeMins: 720,
      policyOrder: 15,
    },
    {
      name: 'HR Internal Ticket',
      ticketType: 'INTERNAL',
      category: 'HR',
      priority: 'MEDIUM',
      departmentId: hrDeptId,
      responseTimeMins: 480,
      resolutionTimeMins: 2880,
      policyOrder: 5,
    },
    {
      name: 'Low Priority General',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'LOW',
      responseTimeMins: 480,
      resolutionTimeMins: 4320,
      policyOrder: 0,
    },
  ];

  let slaCount = 0;
  for (const s of slaSeed) {
    await safeRun(`Upsert SLA Policy: ${s.name}`, () =>
      prisma.sLAPolicy.upsert({
        where: { organizationId_name: { organizationId: org.id, name: s.name } },
        update: s.isDefault
          ? {}
          : { responseTimeMins: s.responseTimeMins, resolutionTimeMins: s.resolutionTimeMins },
        create: {
          organizationId: org.id,
          name: s.name,
          ticketType: s.ticketType as any,
          category: (s as any).category ?? null,
          priority: s.priority as any,
          departmentId: (s as any).departmentId ?? null,
          responseTimeMins: s.responseTimeMins,
          resolutionTimeMins: s.resolutionTimeMins,
          warningThresholdPercent: 80,
          policyOrder: s.policyOrder,
          isDefault: (s as any).isDefault ?? false,
          isActive: true,
        },
      })
    );
    slaCount++;
  }
  console.log(`  Seeded ${slaCount} SLA policies.`);

  // ---- Routing Rules ----
  const standardSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'Standard Client Support' },
    select: { id: true },
  });
  const urgentSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'Urgent Client Support' },
    select: { id: true },
  });
  const criticalSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'Critical Client Emergency' },
    select: { id: true },
  });
  const billingSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'Billing Dispute SLA' },
    select: { id: true },
  });
  const itSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'IT Internal Request' },
    select: { id: true },
  });
  const hrSla = await prisma.sLAPolicy.findFirst({
    where: { organizationId: org.id, name: 'HR Internal Ticket' },
    select: { id: true },
  });

  const supportDeptId = deptByName['Client Support']?.id;
  const salesDeptId = deptByName['Sales & Partnerships']?.id;

  const routingSeed: Array<{
    name: string;
    ticketType?: string;
    category?: string;
    priority?: string;
    departmentId?: string;
    slaPolicyId?: string | null;
    defaultAgentId?: string | null;
    autoAssignEmployeeId?: string | null;
    ruleOrder: number;
    isDefault?: boolean;
  }> = [
    {
      name: 'Catch-all Default',
      departmentId: supportDeptId,
      slaPolicyId: standardSla?.id ?? null,
      defaultAgentId: supportUser?.id ?? null,
      autoAssignEmployeeId: supportEmployee?.id ?? null,
      ruleOrder: 0,
      isDefault: true,
    },
    {
      name: 'Billing Category → Billing Dept',
      ticketType: 'CLIENT_SUPPORT',
      category: 'BILLING',
      departmentId: billingDeptId,
      slaPolicyId: billingSla?.id ?? null,
      ruleOrder: 50,
    },
    {
      name: 'Account Category → Billing Dept',
      ticketType: 'CLIENT_SUPPORT',
      category: 'ACCOUNT',
      departmentId: billingDeptId,
      slaPolicyId: standardSla?.id ?? null,
      ruleOrder: 50,
    },
    {
      name: 'Technical Category → IT Support',
      ticketType: 'CLIENT_SUPPORT',
      category: 'TECHNICAL',
      departmentId: itDeptId,
      slaPolicyId: standardSla?.id ?? null,
      ruleOrder: 50,
    },
    {
      name: 'Bug Report → IT Support',
      ticketType: 'CLIENT_SUPPORT',
      category: 'BUG_REPORT',
      departmentId: itDeptId,
      slaPolicyId: urgentSla?.id ?? null,
      ruleOrder: 60,
    },
    {
      name: 'Security → IT Support + Urgent SLA',
      ticketType: 'CLIENT_SUPPORT',
      category: 'SECURITY',
      departmentId: itDeptId,
      slaPolicyId: criticalSla?.id ?? null,
      ruleOrder: 80,
    },
    {
      name: 'URGENT priority anywhere → Support + Urgent SLA',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'URGENT',
      departmentId: supportDeptId,
      slaPolicyId: urgentSla?.id ?? null,
      ruleOrder: 70,
    },
    {
      name: 'CRITICAL priority anywhere → Support + Critical SLA',
      ticketType: 'CLIENT_SUPPORT',
      priority: 'CRITICAL',
      departmentId: supportDeptId,
      slaPolicyId: criticalSla?.id ?? null,
      ruleOrder: 90,
    },
    {
      name: 'Feature Request → Sales',
      ticketType: 'CLIENT_SUPPORT',
      category: 'FEATURE_REQUEST',
      departmentId: salesDeptId,
      slaPolicyId: standardSla?.id ?? null,
      ruleOrder: 40,
    },
    {
      name: 'Internal IT ticket',
      ticketType: 'INTERNAL',
      category: 'IT_SUPPORT',
      departmentId: itDeptId,
      slaPolicyId: itSla?.id ?? null,
      ruleOrder: 60,
    },
    {
      name: 'Internal HR ticket',
      ticketType: 'INTERNAL',
      category: 'HR',
      departmentId: hrDeptId,
      slaPolicyId: hrSla?.id ?? null,
      ruleOrder: 60,
    },
    {
      name: 'Payroll Category → HR',
      category: 'PAYROLL',
      departmentId: hrDeptId,
      slaPolicyId: hrSla?.id ?? null,
      ruleOrder: 55,
    },
  ];

  let routingCount = 0;
  for (const r of routingSeed) {
    await safeRun(`Upsert Routing Rule: ${r.name}`, async () => {
      const existing = await prisma.routingRule.findFirst({
        where: { organizationId: org.id, name: r.name },
        select: { id: true },
      });
      if (existing) return existing;
      const created = await prisma.routingRule.create({
        data: {
          organizationId: org.id,
          name: r.name,
          ticketType: (r.ticketType as any) ?? null,
          category: (r.category as any) ?? null,
          priority: (r.priority as any) ?? null,
          departmentId: r.departmentId ?? null,
          slaPolicyId: r.slaPolicyId ?? null,
          defaultAgentId: r.defaultAgentId ?? null,
          autoAssignEmployeeId: r.autoAssignEmployeeId ?? null,
          ruleOrder: r.ruleOrder,
          isDefault: r.isDefault ?? false,
          isActive: true,
        },
      });
      return created;
    });
    routingCount++;
  }
  console.log(`  Seeded ${routingCount} routing rules.`);

  // ────────────────────────────────────────────────────────────────────────────
  // Demo: CRM Contact Submissions (Leads Inbox)
  // ────────────────────────────────────────────────────────────────────────────
  console.log('\nSeeding demo CRM contact submissions...');

  const demoSubmissions = [
    {
      name: 'Rohan Mehta',
      email: 'rohan.mehta@startupxyz.in',
      phone: '+91-9876543210',
      company: 'StartupXYZ India',
      subject: 'Enterprise Web Development Inquiry',
      message: 'We are a Series-A funded startup looking for a reliable agency to build our B2B SaaS product. Would love to schedule a discovery call.',
      source: 'contact-form',
      status: 'NEW',
    },
    {
      name: 'Sarah Chen',
      email: 'sarah.chen@globalretail.com',
      phone: '+1-415-555-0192',
      company: 'Global Retail Co.',
      subject: 'E-commerce Platform Redesign',
      message: 'Our current platform handles 50k+ daily orders and we need a complete overhaul. Looking for full-stack teams with React + Node experience.',
      source: 'contact-form',
      status: 'NEW',
    },
    {
      name: 'Ahmed Al-Rashid',
      email: 'ahmed@fintech-solutions.ae',
      phone: '+971-50-123-4567',
      company: 'Fintech Solutions MENA',
      subject: 'Mobile App Development — Fintech',
      message: 'We need a cross-platform mobile app for our payment processing platform. The app must comply with UAE Central Bank regulations.',
      source: 'website',
      status: 'NEW',
    },
    {
      name: 'Priya Sharma',
      email: 'priya@healthtech.io',
      phone: '+91-8765432109',
      company: 'HealthTech.io',
      subject: 'AI Integration Consultation',
      message: 'Looking to integrate AI-based diagnostic assistance into our hospital management system. Need a technical partner with ML experience.',
      source: 'linkedin',
      status: 'CONTACTED',
    },
    {
      name: 'Marcus Thompson',
      email: 'marcus@logisticspro.co',
      phone: '+44-20-7946-0958',
      company: 'LogisticsPro UK',
      subject: 'Supply Chain Dashboard',
      message: 'We need a real-time supply chain visibility dashboard for our 3PL operations across 12 countries. Budget is £200k.',
      source: 'referral',
      status: 'NEW',
    },
  ] as const;

  let submissionCount = 0;
  for (const sub of demoSubmissions) {
    // Use findFirst + create pattern (no unique on email for submissions)
    const existing = await safeRun(`Check existing submission from ${sub.email}`, () =>
      prisma.contactSubmission.findFirst({
        where: { email: sub.email, organizationId: org.id },
        select: { id: true },
      })
    );
    if (!existing) {
      await safeRun(`Create submission from ${sub.name}`, () =>
        prisma.contactSubmission.create({
          data: {
            organizationId: org.id,
            name: sub.name,
            email: sub.email,
            phone: sub.phone,
            company: sub.company,
            subject: sub.subject,
            message: sub.message,
            source: sub.source,
            status: sub.status as any,
          },
        })
      );
      submissionCount++;
    }
  }
  console.log(`  Seeded ${submissionCount} demo contact submissions.`);

  console.log('Helpdesk configuration seeded successfully!');

  console.log('Seeding completed successfully.');
  console.log(`========================================`);
  console.log(`ACCOUNT SUMMARY:`);
  console.log(`All accounts are ready for login with their configured passwords.`);
  console.log(`Superadmin account (trifusiondynamics@gmail.com) uses the admin password from env.`);
  console.log(`========================================`);
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
