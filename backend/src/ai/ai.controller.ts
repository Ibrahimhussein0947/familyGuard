import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean } from 'class-validator';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { AiService } from './ai.service';

class SetAiDto { @IsBoolean() enabled: boolean; }

@Controller()
@UseGuards(UserAuthGuard)
export class AiController {
  constructor(private readonly svc: AiService) {}

  @Get('families/:familyId/ai-summaries')
  settings(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.settings(u.id, f); }

  @Put('families/:familyId/ai-summaries')
  set(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: SetAiDto) { return this.svc.setEnabled(u.id, f, dto.enabled); }

  @Get('children/:childId/ai-summary') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  summary(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.summary(u.id, c); }
}
