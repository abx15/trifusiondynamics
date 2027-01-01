import { Injectable, Logger } from '@nestjs/common';
import { verifyToken } from '@clerk/backend';
import * as jwt from 'jsonwebtoken';
import { JwtPayload } from '@agency-os/types';
import { PrismaService } from '../../modules/database/prisma.service';
import { isAccessTokenBlocked } from '../../modules/auth/access-token-blocklist';
import { redisService } from '../../modules/database/redis.service';

const CLERK_ISSUER_MARKER = 'clerk';

function decodeUnverified(token: string): any | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function isClerkToken(token: string): boolean {
  const payload = decodeUnverified(token);
  const iss = typeof payload?.iss === 'string' ? payload.iss : '';
  return iss.toLowerCase().includes(CLERK_ISSUER_MARKER);
}

/**
 * Resolves an inbound bearer/session token to the canonical {@link JwtPayload}
 * used across the service.
 *
 * Two token families are accepted during the Clerk migration:
 *
 * 1. Legacy AgencyOS JWTs — verified with JWT_ACCESS_SECRET. The decoded
 *    payload already carries sub/orgId/roles/permissions.
 * 2. Clerk session tokens — verified via @clerk/backend `verifyToken`
 *    (JWKS-backed when CLERK_SECRET_KEY is set). `sub` is the Clerk user id
 *    (`user_...`); we resolve it to the local `auth.User` row via
 *    `clerkUserId` and rebuild the same JwtPayload shape with the DB user id
 *    as `sub`, so every downstream guard/module keeps working unchanged.
 *
 * Returns null when the token is invalid, expired, blocked, or has no
 * matching local user.
 */
@Injectable()
export class AuthTokenService {
  private readonly logger = new Logger(AuthTokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolveToken(token: string): Promise<JwtPayload | null> {
    if (isClerkToken(token)) {
      return this.resolveClerkToken(token);
    }
    return this.resolveLegacyToken(token);
  }

  private async resolveLegacyToken(token: string): Promise<JwtPayload | null> {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      this.logger.error('JWT_ACCESS_SECRET not set');
      return null;
    }
    try {
      if (await isAccessTokenBlocked(token, redisService)) {
        return null;
      }
      return jwt.verify(token, secret) as JwtPayload;
    } catch {
      return null;
    }
  }

  private async resolveClerkToken(token: string): Promise<JwtPayload | null> {
    const secretKey = process.env.CLERK_SECRET_KEY;
    if (!secretKey) {
      this.logger.warn('CLERK_SECRET_KEY not set — cannot verify Clerk token');
      return null;
    }

    let claims: { sub?: string };
    try {
      claims = (await verifyToken(token, { secretKey })) as { sub?: string };
    } catch (err) {
      this.logger.debug(
        `Clerk token verification failed: ${(err as Error).message}`,
      );
      return null;
    }

    const clerkUserId = claims.sub;
    if (!clerkUserId) return null;

    const user = await this.prisma.user.findUnique({
      where: { clerkUserId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) return null;

    const permissionsList = Array.from(
      new Set(
        user.roles.flatMap((ur) =>
          ur.role.permissions.map((rp) => rp.permission.action),
        ),
      ),
    );
    const rolesList = user.roles.map((ur) => ur.role.name);

    return {
      sub: user.id,
      email: user.email,
      orgId: user.organizationId,
      roles: rolesList,
      permissions: permissionsList,
      linkedClientId: user.linkedClientId ?? null,
    };
  }
}
