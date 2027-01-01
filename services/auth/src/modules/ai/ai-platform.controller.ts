import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  HttpException,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type JwtPayload } from '@agency-os/types';
import { AiService } from './ai.service';

/**
 * AI Platform admin + conversation proxy.
 *
 * Forwards to the FastAPI ai-service internal API with the shared secret and
 * caller identity headers. Permission gates:
 *  - ai:read  → conversations list/history, usage analytics, provider status
 *  - ai:write → knowledge base mutations, conversation deletion
 */
@Controller('ai-platform')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AiPlatformController {
  private readonly base = () =>
    `${process.env.AI_SERVICE_URL || 'http://localhost:8001'}`;
  private readonly secret = () => process.env.AI_SERVICE_SECRET || '';

  constructor(
    private http: HttpService,
    private ai: AiService,
  ) {}

  private headers(user: JwtPayload) {
    return {
      'X-Internal-Secret': this.secret(),
      'X-User-Id': user.sub,
      'X-Org-Id': user.orgId,
      'X-User-Roles': (user.roles ?? []).join(','),
      'Content-Type': 'application/json',
    };
  }

  private async forward(
    method: 'get' | 'post' | 'delete',
    path: string,
    user: JwtPayload,
    body?: any,
    query?: Record<string, any>,
  ) {
    try {
      const resp = await firstValueFrom(
        this.http.request({
          method,
          url: `${this.base()}${path}`,
          headers: this.headers(user),
          data: body,
          params: query,
        }),
      );
      return resp.data;
    } catch (error: any) {
      const status = error.response?.status ?? HttpStatus.BAD_GATEWAY;
      throw new HttpException(
        error.response?.data ?? 'AI service request failed',
        status,
      );
    }
  }

  // ---------------- Conversations ----------------

  @Get('conversations')
  @RequirePermissions('ai:read')
  listConversations(@CurrentUser() user: JwtPayload) {
    return this.forward('get', '/internal/conversations', user);
  }

  @Get('conversations/:id/messages')
  @RequirePermissions('ai:read')
  conversationMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.forward('get', `/internal/conversations/${id}/messages`, user);
  }

  @Delete('conversations/:id')
  @RequirePermissions('ai:write')
  deleteConversation(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.forward('delete', `/internal/conversations/${id}`, user);
  }

  // ---------------- Knowledge base ----------------

  @Get('knowledge')
  @RequirePermissions('ai:read')
  listKnowledge(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: string,
  ) {
    return this.forward('get', '/internal/knowledge', user, undefined, { status });
  }

  @Post('knowledge/text')
  @RequirePermissions('ai:write')
  addTextKnowledge(@CurrentUser() user: JwtPayload, @Body() body: any) {
    return this.forward('post', '/internal/knowledge/text', user, body);
  }

  @Post('knowledge/url')
  @RequirePermissions('ai:write')
  addUrlKnowledge(@CurrentUser() user: JwtPayload, @Body() body: any) {
    return this.forward('post', '/internal/knowledge/url', user, body);
  }

  @Post('knowledge/upload')
  @RequirePermissions('ai:write')
  async uploadKnowledge(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      fileName: string;
      mimeType?: string;
      contentBase64: string;
      title?: string;
      visibility?: string;
      allowedRoles?: string[];
      category?: string;
    },
  ) {
    // JSON body limit is 5mb → ~3.7MB binary max. Larger files should go
    // through direct object-storage ingestion (future work).
    const content = Buffer.from(body.contentBase64, 'base64');
    if (!content.length) {
      throw new HttpException('Empty file content', HttpStatus.BAD_REQUEST);
    }
    if (content.length > 3.5 * 1024 * 1024) {
      throw new HttpException('File exceeds 3.5MB limit', HttpStatus.PAYLOAD_TOO_LARGE);
    }
    // Re-encode as multipart for the ai-service UploadFile endpoint.
    const boundary = '----AgencyOSKB' + Date.now();
    const meta = (name: string, value: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${body.fileName}"\r\nContent-Type: ${body.mimeType || 'application/octet-stream'}\r\n\r\n`,
        'utf8',
      ),
      content,
      Buffer.from(
        meta('title', body.title || body.fileName) +
          meta('visibility', body.visibility || 'internal') +
          meta('allowedRoles', (body.allowedRoles || []).join(',')) +
          meta('category', body.category || '') +
          `--${boundary}--\r\n`,
        'utf8',
      ),
    ]);
    try {
      const resp = await firstValueFrom(
        this.http.post(`${this.base()}/internal/knowledge/upload`, payload, {
          timeout: 120000, // ingestion embeds + indexes synchronously
          headers: {
            ...this.headers(user),
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
          },
        }),
      );
      return resp.data;
    } catch (error: any) {
      const status = error.response?.status ?? HttpStatus.BAD_GATEWAY;
      throw new HttpException(error.response?.data ?? 'Upload failed', status);
    }
  }

  @Delete('knowledge/:id')
  @RequirePermissions('ai:write')
  deleteKnowledge(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.forward('delete', `/internal/knowledge/${id}`, user);
  }

  @Get('knowledge/index/status')
  @RequirePermissions('ai:read')
  knowledgeIndexStatus(@CurrentUser() user: JwtPayload) {
    return this.forward('get', '/internal/knowledge/index/status', user);
  }

  // ---------------- Admin / usage ----------------

  @Get('usage')
  @RequirePermissions('ai:read')
  usage(@CurrentUser() user: JwtPayload, @Query('days') days?: string) {
    return this.forward('get', '/internal/admin/usage', user, undefined, {
      days: days ? parseInt(days, 10) : undefined,
    });
  }

  @Get('providers')
  @RequirePermissions('ai:read')
  providers(@CurrentUser() user: JwtPayload) {
    return this.forward('get', '/internal/admin/providers', user);
  }
}
