import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { productionConfigProblems } from './common/config-guard';

async function bootstrap() {
  // Checked before the app modules are loaded, so the operator sees every problem at once instead of the first one.
  const problems = productionConfigProblems(process.env);
  if (problems.length) throw new Error('Refusing to start with unsafe production configuration:\n- ' + problems.join('\n- '));

  const { AppModule } = await import('./app.module');
  const { configureApp } = await import('./app.factory');
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  // behind a TLS-terminating proxy in production so req.ip and rate limits use the client address
  if (process.env.TRUST_PROXY === '1') app.getHttpAdapter().getInstance().set('trust proxy', 1);
  configureApp(app);
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  // HTTPS is terminated by the reverse proxy / load balancer in deployment (see documentation/deploy/RUNBOOK.md).
  console.log(`FamilyGuard API listening on :${port}/v1`);
}
void bootstrap();
