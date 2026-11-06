import { INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Shared by main.ts and the tests so both run the same pipeline. */
export function configureApp(app: INestApplication) {
  app.use(helmet());
  // Browser clients (the parent web build) need CORS. Mobile apps do not. Explicit allow-list only:
  // CORS_ORIGINS="http://localhost:8080,https://app.example.com". Unset = no cross-origin access.
  const origins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length) app.enableCors({ origin: origins, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'] });
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter());
  return app;
}
