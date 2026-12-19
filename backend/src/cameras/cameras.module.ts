import { Module } from '@nestjs/common';
import { ClaudeVisionClient, VISION_CLIENT } from '../ai/vision.client';
import { CamerasController } from './cameras.controller';
import { CamerasService } from './cameras.service';

@Module({
  controllers: [CamerasController],
  providers: [CamerasService, { provide: VISION_CLIENT, useFactory: () => ClaudeVisionClient.fromEnv() }],
})
export class CamerasModule {}
