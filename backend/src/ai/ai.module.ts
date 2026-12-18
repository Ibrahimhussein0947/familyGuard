import { Module } from '@nestjs/common';
import { InsightsModule } from '../insights/insights.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AI_CLIENT, ClaudeClient } from './claude.client';

@Module({
  imports: [InsightsModule],
  controllers: [AiController],
  providers: [AiService, { provide: AI_CLIENT, useFactory: () => ClaudeClient.fromEnv() }],
})
export class AiModule {}
