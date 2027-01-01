import { Module, Global } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { RequestContextService } from '../../common/context/request-context.service';
import { UnitOfWorkService } from '../../common/prisma/unit-of-work.service';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxPublisher } from '../../common/events/outbox.publisher';
import { AuthTokenService } from '../../common/auth/auth-token.service';

@Global()
@Module({
  providers: [
    PrismaService,
    RequestContextService,
    UnitOfWorkService,
    AuditService,
    OutboxPublisher,
    AuthTokenService,
  ],
  exports: [
    PrismaService,
    RequestContextService,
    UnitOfWorkService,
    AuditService,
    OutboxPublisher,
    AuthTokenService,
  ],
})
export class DatabaseModule {}
