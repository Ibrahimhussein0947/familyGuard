import { INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { requestContext } from './common/request-context';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Shared by main.ts and the tests so both run the same pipeline. */
export function configureApp(app: INestApplication) {
  app.use(helmet());
  app.use((req: { ip?: string; headers: Record<string, string | undefined> }, _res: unknown, next: () => void) =>
    requestContext.run({ ip: req.ip ?? null, client: req.headers['user-agent']?.slice(0, 120) ?? null }, next));
  // Browser clients (the parent web build) need CORS. Mobile apps do not. Explicit allow-list only:
  // CORS_ORIGINS="http://localhost:8080,https://app.example.com". Unset = no cross-origin access.
  const origins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length) app.enableCors({ origin: origins, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'] });
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter());
  return app;
}
