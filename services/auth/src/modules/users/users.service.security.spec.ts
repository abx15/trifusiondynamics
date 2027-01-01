import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { mockDeep } from 'jest-mock-extended';
import { UsersService } from './users.service';
import { PrismaService } from '../database/prisma.service';

describe('UsersService security invariants', () => {
  const makeService = () => {
    const prisma = mockDeep<PrismaService>();
    return { prisma, service: new UsersService(prisma) };
  };

  it('rejects unknown roles instead of falling back to an arbitrary role', async () => {
    const { prisma, service } = makeService();

    await expect(
      service.createUserByAdmin(
        {
          email: 'new-user@example.com',
          name: 'New User',
          role: 'unexpected-role',
        } as any,
        'org-1',
        false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('prevents organization admins from assigning the platform super-admin role', async () => {
    const { prisma, service } = makeService();

    await expect(
      service.createUserByAdmin(
        {
          email: 'new-user@example.com',
          name: 'New User',
          role: 'super_admin',
        } as any,
        'org-1',
        false,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects direct per-user permission grants to avoid mutating shared role permissions', async () => {
    const { prisma, service } = makeService();

    await expect(
      service.createUserByAdmin(
        {
          email: 'new-user@example.com',
          name: 'New User',
          role: 'client',
          permissions: ['super_admin:all'],
        } as any,
        'org-1',
        true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.rolePermission.upsert).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects unknown roles during approval instead of silently skipping them', async () => {
    const { prisma, service } = makeService();
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      organizationId: 'org-1',
    } as any);

    await expect(
      service.approveUser('user-1', 'org-1', ['not-a-real-role'], false),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.role.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects empty role replacement rather than leaving an account without roles', async () => {
    const { prisma, service } = makeService();
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      organizationId: 'org-1',
    } as any);

    await expect(
      service.updateUser('user-1', 'org-1', { roles: [] }, false),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
