import { Module } from '@nestjs/common';
import { InsightsModule } from '../insights/insights.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AI_CLIENT } from './claude.client';
import { aiFromEnv } from './ollama.client';

@Module({
  imports: [InsightsModule],
  controllers: [AiController],
  providers: [AiService, { provide: AI_CLIENT, useFactory: () => aiFromEnv() }],
})
export class AiModule {}
