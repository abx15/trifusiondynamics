import {
  Injectable,
  UnauthorizedException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RefreshDto } from './dto/refresh.dto';
import { RateLimitService } from '../database/rate-limit.service';
import { SecretsService } from '../secrets/secrets.service';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { JwtPayload, AuthResponse } from '@agency-os/types';
import { Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { RedisService } from '../database/redis.service';
import { blockAccessToken } from './access-token-blocklist';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private redis: RedisService,
    private rateLimit: RateLimitService,
    private secrets: SecretsService,
  ) {}

  private async getJwtSecret(): Promise<string> {
    const secret =
      process.env.JWT_ACCESS_SECRET ||
      (await this.secrets.getJwtAccessSecret());
    if (!secret) {
      throw new Error('JWT_ACCESS_SECRET not found in secret provider');
    }
    return secret;
  }

  private async getJwtRefreshSecret(): Promise<string> {
    const secret =
      process.env.JWT_REFRESH_SECRET ||
      (await this.secrets.getJwtRefreshSecret());
    if (!secret) {
      throw new Error('JWT_REFRESH_SECRET not found in secret provider');
    }
    return secret;
  }

  private async generateAccessToken(payload: JwtPayload): Promise<string> {
    const secret = await this.getJwtSecret();
    return jwt.sign(payload, secret, { expiresIn: '1h' });
  }

  private async generateRefreshToken(payload: JwtPayload): Promise<string> {
    const secret = await this.getJwtRefreshSecret();
    return jwt.sign({ sub: payload.sub }, secret, {
      expiresIn: '7d',
    });
  }

  async login(
    dto: LoginDto,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuthResponse> {
    const inputIdentifier = dto.email.trim().toLowerCase();

    // Brute-force protection: reject if the email is currently locked out.
    const isLocked = await this.rateLimit.isLoginLocked(inputIdentifier);
    if (isLocked) {
      throw new HttpException(
        'Too many failed login attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      const user = await this.prisma.user.findFirst({
        where: {
          OR: [{ email: inputIdentifier }, { phone: inputIdentifier }],
        },
        include: {
          organization: {
            select: { id: true, name: true, slug: true, isActive: true },
          },
          roles: {
            include: {
              role: {
                include: {
                  permissions: {
                    include: {
                      permission: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!user) {
        throw new UnauthorizedException('Invalid credentials');
      }

      if (!user.isActive) {
        throw new UnauthorizedException('Your account has been deactivated');
      }

      if (!user.organization.isActive) {
        throw new UnauthorizedException('Your organization has been archived');
      }

      // Verify password
      const isPasswordValid = await bcrypt.compare(dto.password, user.password);
      if (!isPasswordValid) {
        // Record failed attempt for brute-force tracking.
        await this.rateLimit.recordFailedLogin(inputIdentifier);
        throw new UnauthorizedException('Invalid credentials');
      }

      // Successful login — reset any previous failed attempts.
      await this.rateLimit.resetLoginAttempts(inputIdentifier);

      // Enforce password change if required
      if (user.mustChangePassword) {
        throw new HttpException(
          'You must change your password before continuing',
          HttpStatus.FORBIDDEN,
        );
      }

      // 5. Single Active Session Enforcement: Revoke ALL existing active refresh tokens
      //    and issue a new one — both must succeed atomically to avoid a state where
      //    the user is logged out of every session but has no new session.
      const permissionsList = Array.from(
        new Set(
          user.roles.flatMap((ur) =>
            ur.role.permissions.map((rp) => rp.permission.action),
          ),
        ),
      );

      const rolesList = user.roles.map((ur) => ur.role.name);

      const jwtPayload: JwtPayload = {
        sub: user.id,
        email: user.email,
        orgId: user.organizationId,
        roles: rolesList,
        permissions: permissionsList,
        linkedClientId: user.linkedClientId ?? null,
      };

      const accessToken = await this.generateAccessToken(jwtPayload);
      const refreshToken = await this.generateRefreshToken(jwtPayload);

      await this.prisma.$transaction(
        async (tx) => {
          await tx.refreshToken.updateMany({
            where: { userId: user.id, revoked: false },
            data: { revoked: true },
          });

          await tx.refreshToken.create({
            data: {
              token: refreshToken,
              userId: user.id,
              expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
              revoked: false,
            },
          });
        },
        { timeout: 20000, maxWait: 10000 },
      );

      // 9. Log successful login (MongoDB removed, skipping)
      return {
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isActive: user.isActive,
          mustChangePassword: user.mustChangePassword,
          organizationId: user.organizationId,
          organization: {
            id: user.organization.id,
            name: user.organization.name,
            slug: user.organization.slug,
            isActive: user.organization.isActive,
          },
          roles: rolesList,
          permissions: permissionsList,
          createdAt: user.createdAt.toISOString(),
          updatedAt: user.updatedAt.toISOString(),
        },
      };
    } catch (e) {
      console.error('LOGIN ERROR:', e);
      throw e;
    }
  }

  async register(dto: RegisterDto): Promise<AuthResponse> {
    const email = dto.email.toLowerCase().trim();
    const configuredOrganizationId = process.env.DEFAULT_ORGANIZATION_ID?.trim();

    // Public registration always joins the one configured company. The
    // organizationName supplied by the browser is intentionally not trusted.
    const organization = configuredOrganizationId
      ? await this.prisma.organization.findUnique({ where: { id: configuredOrganizationId } })
      : await this.prisma.organization.findUnique({ where: { slug: 'tfx-ai-demo-org' } });

    if (!organization?.isActive) {
      throw new HttpException(
        'Client registration is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const clientRole = await this.prisma.role.findUnique({ where: { name: 'client' } });
    if (!clientRole) {
      throw new HttpException(
        'Client access role is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      throw new HttpException('An account with this email already exists', HttpStatus.CONFLICT);
    }

    const hashedPassword = await bcrypt.hash(dto.password, 12);
    const result = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          name: dto.name.trim(),
          email,
          organizationId: organization.id,
          status: 'ACTIVE',
        },
      });

      const user = await tx.user.create({
        data: {
          email,
          name: dto.name.trim(),
          password: hashedPassword,
          organizationId: organization.id,
          linkedClientId: client.id,
          isActive: false, // Admin activates the account after registration review.
          mustChangePassword: false,
          roles: { create: { roleId: clientRole.id } },
        },
        include: {
          roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
        },
      });

      return { user, client };
    });

    // Do not issue a usable session to a pending account.
    return {
      accessToken: '',
      refreshToken: '',
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        isActive: result.user.isActive,
        mustChangePassword: result.user.mustChangePassword,
        organizationId: result.user.organizationId,
        roles: ['client'],
        permissions: [],
        createdAt: result.user.createdAt.toISOString(),
        updatedAt: result.user.updatedAt.toISOString(),
      },
    };
  }

  async logout(
    refreshTokenString?: string,
    accessTokenString?: string,
  ): Promise<{ success: boolean }> {
    try {
      if (refreshTokenString) {
        await this.prisma.refreshToken.updateMany({
          where: { token: refreshTokenString, revoked: false },
          data: { revoked: true },
        });
      }

      if (accessTokenString) {
        await blockAccessToken(accessTokenString, this.redis);
      }
    } catch (err) {
      console.warn('Error revoking token on logout:', err);
    }

    return { success: true };
  }

  async refresh(
    dto: RefreshDto,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    // 1. Verify token exists in database
    const dbToken = await this.prisma.refreshToken.findUnique({
      where: { token: dto.refreshToken },
      include: {
        user: {
          include: {
            roles: {
              include: {
                role: {
                  include: {
                    permissions: {
                      include: {
                        permission: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!dbToken || dbToken.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (dbToken.revoked) {
      throw new UnauthorizedException('SESSION_SUPERSEDED');
    }

    const user = dbToken.user;

    // 2. Generate new JWT Payload
    const permissionsList = Array.from(
      new Set(
        user.roles.flatMap((ur) =>
          ur.role.permissions.map((rp) => rp.permission.action),
        ),
      ),
    );

    const rolesList = user.roles.map((ur) => ur.role.name);

    const jwtPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.organizationId,
      roles: rolesList,
      permissions: permissionsList,
    };

    // 3. Rotate Tokens (delete old, create new) — atomic transaction ensures
    //    the old token is revoked and the new one is issued together, so a
    //    crash between the two steps cannot strand the user without a session.
    const newAccessToken = await this.generateAccessToken(jwtPayload);
    const newRefreshToken = await this.generateRefreshToken(jwtPayload);

    await this.prisma.$transaction(
      async (tx) => {
        await tx.refreshToken.delete({ where: { id: dbToken.id } });

        await tx.refreshToken.create({
          data: {
            token: newRefreshToken,
            userId: user.id,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
            revoked: false,
          },
        });
      },
      { timeout: 20000, maxWait: 10000 },
    );

    // 4. Log refresh event (MongoDB removed, skipping)
    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }

  async changePassword(
    userId: string,
    dto: { currentPassword?: string; newPassword: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.mustChangePassword === false && dto.currentPassword) {
      const isPasswordValid = await bcrypt.compare(
        dto.currentPassword,
        user.password,
      );
      if (!isPasswordValid) {
        throw new UnauthorizedException('Current password is incorrect');
      }
    }

    if (
      !dto.newPassword ||
      dto.newPassword.length < 8 ||
      !/\d/.test(dto.newPassword)
    ) {
      throw new HttpException(
        'Password must be at least 8 characters long and contain at least one number',
        HttpStatus.BAD_REQUEST,
      );
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
        mustChangePassword: false,
      },
    });

    return { success: true, message: 'Password changed successfully' };
  }

  async getUserProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        organization: {
          select: { id: true, name: true, slug: true, isActive: true },
        },
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const permissionsList = Array.from(
      new Set(
        user.roles.flatMap((ur) =>
          ur.role.permissions.map((rp) => rp.permission.action),
        ),
      ),
    );

    const rolesList = user.roles.map((ur) => ur.role.name);

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
      organizationId: user.organizationId,
      organization: user.organization,
      roles: rolesList,
      permissions: permissionsList,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  async getUserActivity(userId: string): Promise<any[]> {
    // MongoDB removed, return empty array
    return [];
  }

  // Exchange Code Pattern for Cross-Domain Auth
  async generateExchangeCode(
    userId: string,
    organizationId: string,
  ): Promise<string> {
    const secret = await this.getJwtSecret();
    const code = jwt.sign({ sub: userId, orgId: organizationId }, secret, {
      expiresIn: '120s',
    });

    // Store the code with a TTL in Redis (distributed + single-use).
    // Fall back to the in-memory cache if Redis is unavailable.
    try {
      const stored = await this.redis.set(
        `code:${code}`,
        JSON.stringify({ userId, organizationId }),
        120,
      );
      if (!stored) {
        await this.cacheManager.set(
          `code:${code}`,
          { userId, organizationId },
          120,
        );
      }
    } catch (err) {
      // Cache failed, continuing without it
    }

    return code;
  }

  async exchangeCode(
    code: string,
  ): Promise<{ accessToken: string; refreshToken: string; user: any }> {
    let userId: string | null = null;
    let organizationId: string | null = null;

    // First try Redis (distributed, single-use), then in-memory cache, then JWT.
    const redisCached = await this.redis.get(`code:${code}`);
    if (redisCached) {
      try {
        const parsed = JSON.parse(redisCached) as {
          userId: string;
          organizationId: string;
        };
        userId = parsed.userId;
        organizationId = parsed.organizationId;
        await this.redis.del(`code:${code}`);
      } catch {
        /* fall through to cache/JWT */
      }
    }

    if (!userId) {
      try {
        const cachedData = await this.cacheManager.get(`code:${code}`);
        if (cachedData) {
          userId = (cachedData as any).userId;
          organizationId = (cachedData as any).organizationId;
          await this.cacheManager.del(`code:${code}`);
        } else {
          // Cache miss — fall back to JWT verification
          const secret = await this.getJwtSecret();
          const payload = jwt.verify(code, secret) as any;
          userId = payload.sub;
          organizationId = payload.orgId;
        }
      } catch (cacheErr) {
        // Cache error — try JWT verification directly
        try {
          const secret = await this.getJwtSecret();
          const payload = jwt.verify(code, secret) as any;
          userId = payload.sub;
          organizationId = payload.orgId;
        } catch (jwtErr) {
          throw new UnauthorizedException('Invalid or expired exchange code');
        }
      }
    }

    if (!userId) {
      throw new UnauthorizedException('Invalid or expired exchange code');
    }

    // Get user with roles and permissions
    const user = await this.prisma.user.findFirst({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Construct JWT Payload
    const permissionsList = Array.from(
      new Set(
        user.roles.flatMap((ur) =>
          ur.role.permissions.map((rp) => rp.permission.action),
        ),
      ),
    );

    const rolesList = user.roles.map((ur) => ur.role.name);

    const jwtPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.organizationId,
      roles: rolesList,
      permissions: permissionsList,
    };

    // Generate Tokens
    const accessToken = await this.generateAccessToken(jwtPayload);
    const refreshToken = await this.generateRefreshToken(jwtPayload);

    // Save refresh token to Postgres
    await this.prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        revoked: false,
      },
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        isActive: user.isActive,
        mustChangePassword: user.mustChangePassword,
        organizationId: user.organizationId,
        roles: rolesList,
        permissions: permissionsList,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      },
    };
  }

  /**
   * Provision (or link) a local user from a Clerk `user.created` webhook.
   *
   * Idempotent: existing clerkUserId / external_id / email matches are linked
   * instead of duplicated. Brand-new Clerk sign-ups become pending `client`
   * accounts in the default organization, mirroring the legacy /auth/register
   * flow — an admin activates them before they can sign in.
   */
  async provisionClerkUser(data: {
    id: string;
    primary_email_address_id?: string | null;
    email_addresses?: Array<{
      id?: string;
      email_address?: string;
      verification?: { status?: string | null } | null;
    }>;
    first_name?: string | null;
    last_name?: string | null;
    external_id?: string | null;
  }): Promise<{ action: string; userId?: string }> {
    const clerkUserId = data.id;
    const primaryEmail = data.email_addresses?.find(
      (item) => item.id === data.primary_email_address_id,
    ) ?? data.email_addresses?.[0];
    const email = primaryEmail?.email_address?.toLowerCase().trim();

    if (!clerkUserId || !email) {
      return { action: 'skipped:missing-fields' };
    }
    if (primaryEmail?.verification?.status !== 'verified') {
      return { action: 'skipped:primary-email-not-verified' };
    }

    const name = [data.first_name, data.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();

    const byClerkId = await this.prisma.user.findUnique({
      where: { clerkUserId },
    });
    if (byClerkId) {
      return { action: 'already-linked', userId: byClerkId.id };
    }

    // Only a verified primary email may link a Clerk identity to a local account.
    if (data.external_id) {
      const byExternalId = await this.prisma.user.findUnique({
        where: { id: data.external_id },
      });
      if (byExternalId) {
        await this.prisma.user.update({
          where: { id: byExternalId.id },
          data: { clerkUserId },
        });
        return { action: 'linked-by-external-id', userId: byExternalId.id };
      }
    }

    const byEmail = await this.prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      await this.prisma.user.update({
        where: { id: byEmail.id },
        data: { clerkUserId },
      });
      return { action: 'linked-by-verified-email', userId: byEmail.id };
    }

    const configuredOrganizationId =
      process.env.DEFAULT_ORGANIZATION_ID?.trim();
    const organization = configuredOrganizationId
      ? await this.prisma.organization.findUnique({
          where: { id: configuredOrganizationId },
        })
      : await this.prisma.organization.findUnique({
          where: { slug: 'tfx-ai-demo-org' },
        });

    if (!organization?.isActive) {
      throw new HttpException(
        'Client registration is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const clientRole = await this.prisma.role.findUnique({
      where: { name: 'client' },
    });
    if (!clientRole) {
      throw new HttpException(
        'Client access role is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const unusablePassword = await bcrypt.hash(
      `clerk-managed-${clerkUserId}-${Date.now()}`,
      12,
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          name: name || email,
          email,
          organizationId: organization.id,
          status: 'ACTIVE',
        },
      });

      const user = await tx.user.create({
        data: {
          email,
          name: name || email,
          password: unusablePassword,
          organizationId: organization.id,
          linkedClientId: client.id,
          clerkUserId,
          isActive: false,
          mustChangePassword: false,
          roles: { create: { roleId: clientRole.id } },
        },
      });

      return { user, client };
    });

    return { action: 'created-pending-client', userId: result.user.id };
  }

  async deactivateClerkUser(
    clerkUserId: string,
  ): Promise<{ action: string; userId?: string }> {
    const user = await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: { id: true },
    });
    if (!user) return { action: 'not-found' };

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { isActive: false },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revoked: false },
        data: { revoked: true },
      });
    });

    return { action: 'deactivated', userId: user.id };
  }
}
