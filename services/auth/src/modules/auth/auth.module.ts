import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { ClerkWebhookController } from './clerk-webhook.controller';
import { AuthService } from './auth.service';
import { DatabaseModule } from '../database/database.module';
import { RateLimitModule } from '../database/rate-limit.module';
import { SecretsModule } from '../secrets/secrets.module';

@Module({
  imports: [DatabaseModule, RateLimitModule, SecretsModule],
  controllers: [AuthController, ClerkWebhookController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
