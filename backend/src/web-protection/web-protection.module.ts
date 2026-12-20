import { Module } from '@nestjs/common';
import { AI_CLIENT, ClaudeClient } from '../ai/claude.client';
import { WebProtectionController } from './web-protection.controller';
import { WebProtectionService } from './web-protection.service';

@Module({
  controllers: [WebProtectionController],
  providers: [WebProtectionService, { provide: AI_CLIENT, useFactory: () => ClaudeClient.fromEnv() }],
})
export class WebProtectionModule {}
