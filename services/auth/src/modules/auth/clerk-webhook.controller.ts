import {
  Controller,
  Post,
  Req,
  Res,
  HttpCode,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { verifyWebhook } from '@clerk/backend/webhooks';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';

/**
 * Receives Clerk webhook events (Standard Webhooks / Svix signed).
 *
 * Route: POST /api/webhooks/clerk
 *
 * Handles verified `user.created` / `user.updated` provisioning and
 * `user.deleted` deactivation. Signature is
 * verified with CLERK_WEBHOOK_SIGNING_SECRET via @clerk/backend's
 * verifyWebhook; the route is mounted with a raw body parser in main.ts.
 */
@ApiExcludeController()
@Controller('webhooks')
export class ClerkWebhookController {
  private readonly logger = new Logger(ClerkWebhookController.name);

  constructor(private readonly authService: AuthService) {}

  @Post('clerk')
  @HttpCode(200)
  async handleClerkWebhook(@Req() req: Request, @Res() res: Response) {
    let event;
    try {
      // Re-wrap the raw body + headers as a Web Request for verifyWebhook.
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(', '));
      }
      const webRequest = new Request(
        `${process.env.API_PUBLIC_URL ?? 'http://localhost'}/api/webhooks/clerk`,
        {
          method: 'POST',
          headers,
          body: new Uint8Array(req.body as Buffer),
        },
      );
      event = await verifyWebhook(webRequest);
    } catch (err) {
      this.logger.warn(
        `Clerk webhook verification failed: ${(err as Error).message}`,
      );
      throw new UnauthorizedException('Invalid webhook signature');
    }

    try {
      if (event.type === 'user.created') {
        const result = await this.authService.provisionClerkUser(
          event.data as Parameters<AuthService['provisionClerkUser']>[0],
        );
        this.logger.log(`user.created -> ${result.action}`);
      } else if (event.type === 'user.updated') {
        const result = await this.authService.provisionClerkUser(
          event.data as Parameters<AuthService['provisionClerkUser']>[0],
        );
        this.logger.log(`user.updated -> ${result.action}`);
      } else if (event.type === 'user.deleted') {
        const result = await this.authService.deactivateClerkUser(event.data.id);
        this.logger.log(`user.deleted -> ${result.action}`);
      } else {
        this.logger.debug(`Unhandled Clerk event: ${event.type}`);
      }
    } catch (err) {
      // Return 500 so Clerk retries the delivery.
      this.logger.error(
        `Failed to process Clerk event ${event.type}: ${(err as Error).message}`,
      );
      return res.status(500).json({ error: 'processing failed' });
    }

    return res.status(200).json({ received: true });
  }
}
