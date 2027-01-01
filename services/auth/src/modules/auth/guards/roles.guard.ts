import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtPayload } from '@agency-os/types';

const SUPER_ADMIN_ROLES = new Set(['superadmin', 'super_admin']);
const CONTACT_SUBMISSION_PERMISSIONS = new Set([
  'contact-submissions:read',
  'contact-submissions:write',
]);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      'permissions',
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as JwtPayload | undefined;

    if (!user) {
      throw new ForbiddenException('User session not found');
    }

    const roles = (user.roles ?? []).map((role) => role.toLowerCase());
    const isSuperAdmin = roles.some((role) => SUPER_ADMIN_ROLES.has(role));

    // Individual website enquiries are visible only to Admin, never to
    // Super Admin. This deny rule is applied before any elevated-role bypass.
    if (
      isSuperAdmin &&
      requiredPermissions.some((permission) =>
        CONTACT_SUBMISSION_PERMISSIONS.has(permission),
      )
    ) {
      throw new ForbiddenException('Contact submissions are restricted to Admin');
    }

    if (isSuperAdmin) {
      return true;
    }

    // Admin, Analyst and Support must all satisfy explicit permission grants.
    const hasAllPermissions = requiredPermissions.every((permission) =>
      user.permissions?.includes(permission),
    );

    if (!hasAllPermissions) {
      throw new ForbiddenException('Insufficient permissions');
    }

    return true;
  }
}
