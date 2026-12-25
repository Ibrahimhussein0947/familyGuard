import { Module } from '@nestjs/common';
import { AI_CLIENT } from '../ai/claude.client';
import { aiFromEnv } from '../ai/ollama.client';
import { WebProtectionController } from './web-protection.controller';
import { WebProtectionService } from './web-protection.service';

@Module({
  controllers: [WebProtectionController],
  providers: [WebProtectionService, { provide: AI_CLIENT, useFactory: () => aiFromEnv() }],
})
export class WebProtectionModule {}
