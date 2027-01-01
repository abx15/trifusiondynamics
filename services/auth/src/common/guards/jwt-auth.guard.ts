import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { JwtPayload } from '@agency-os/types';
import { AuthTokenService } from '../auth/auth-token.service';
import { isAccessTokenBlocked } from '../../modules/auth/access-token-blocklist';
import { redisService } from '../../modules/database/redis.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Optional() private readonly authTokens?: AuthTokenService,
  ) {}

  /** Legacy JWT verification — used when AuthTokenService is unavailable (e.g. tests). */
  private async verifyLegacyToken(token: string): Promise<JwtPayload | null> {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) return null;
    try {
      if (await isAccessTokenBlocked(token, redisService)) return null;
      return jwt.verify(token, secret) as JwtPayload;
    } catch {
      return null;
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    // 1. Try Bearer header first, then cookie
    let token: string | undefined;

    if (request.headers.authorization) {
      const parts = request.headers.authorization.split(' ');
      if (parts[0] === 'Bearer' && parts[1]) {
        token = parts[1];
      }
    }

    if (!token && request.cookies?.access_token) {
      token = request.cookies.access_token;
    }

    if (!token) {
      throw new UnauthorizedException('Authentication token required');
    }

    const payload = this.authTokens
      ? await this.authTokens.resolveToken(token)
      : await this.verifyLegacyToken(token);

    if (!payload) {
      throw new UnauthorizedException(
        'Invalid or expired authentication token',
      );
    }

    request.user = payload as JwtPayload;
    return true;
  }
}
