import { Global, Logger, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { NotificationsController } from '../notifications/notifications.controller';
import { NotificationsService } from '../notifications/notifications.service';
import { AccessService } from './access.service';
import { AuditService } from './audit.service';
import { CryptoService } from './crypto.service';
import { DeviceAuthGuard, RolesGuard, UserAuthGuard } from './guards';
import { PrismaService } from './prisma.service';
import { PushService } from './push.service';

function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET (min 32 chars) is required in production');
  new Logger('Config').warn('JWT_SECRET missing or short: using an insecure development secret');
  return 'dev-only-insecure-secret-change-me-0000';
}

const providers = [PrismaService, CryptoService, AuditService, AccessService, PushService, NotificationsService,
  UserAuthGuard, DeviceAuthGuard, RolesGuard];

@Global()
@Module({
  imports: [JwtModule.register({ global: true, secret: jwtSecret(), signOptions: { algorithm: 'HS256' } })],
  controllers: [NotificationsController],
  providers,
  exports: providers,
})
export class CommonModule {}
