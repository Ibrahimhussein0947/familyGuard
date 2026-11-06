import { Controller, HttpCode, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { InsightsService } from './insights.service';

@Controller()
@UseGuards(UserAuthGuard)
export class InsightsController {
  constructor(private readonly svc: InsightsService) {}

  /** Rule-based insights for the latest 7 complete days. Each carries the figures it was computed from. */
  @Get('children/:childId/insights')
  list(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.list(u.id, c); }

  @Post('insights/:id/dismiss') @HttpCode(200)
  dismiss(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.dismiss(u.id, id); }
}
