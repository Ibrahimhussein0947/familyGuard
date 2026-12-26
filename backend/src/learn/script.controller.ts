import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { AuthDevice, CurrentDevice, DeviceAuthGuard } from '../common/guards';
import { Level, LEVELS } from './script';
import { ScriptService } from './script.service';

export class MakeLessonDto {
  @IsInt() @Min(1) @Max(200) from: number;
  @IsInt() @Min(1) @Max(200) to: number;
  @IsIn(Object.keys(LEVELS)) level: Level;
}

@Controller('device/learn')
@UseGuards(DeviceAuthGuard)
export class ScriptController {
  constructor(private readonly svc: ScriptService) {}

  @Get('documents/:id/chapters')
  chapters(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.chapters(d.childId, id); }

  @Post('documents/:id/lessons') @HttpCode(202) @Throttle({ default: { limit: 3, ttl: 60_000 } })
  start(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MakeLessonDto) { return this.svc.start(d.childId, id, dto.from, dto.to, dto.level); }

  @Get('scripts/:id')
  read(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.read(d.childId, id); }
}
