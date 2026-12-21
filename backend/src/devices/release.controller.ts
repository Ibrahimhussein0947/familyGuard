import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { ReleaseService } from './release.service';

/** The parent's side of a support release: see it coming, stop it. */
@Controller()
@UseGuards(UserAuthGuard)
export class ReleaseController {
  constructor(private readonly svc: ReleaseService) {}

  @Get('families/:familyId/releases')
  pending(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.pendingForGuardian(u.id, f); }

  @Post('releases/:releaseId/cancel') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('releaseId', ParseUUIDPipe) id: string) { return this.svc.cancelByGuardian(u.id, id); }
}
