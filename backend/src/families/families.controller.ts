import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { CreateChildDto, SupportAccessDto, SupportHelpDto } from './families.dto';
import { FamiliesService } from './families.service';

@Controller()
@UseGuards(UserAuthGuard)
export class FamiliesController {
  constructor(private readonly svc: FamiliesService) {}

  @Get('families') list(@CurrentUser() u: AuthUser) { return this.svc.listFamilies(u.id); }

  @Put('families/:familyId/support-access')
  supportAccess(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: SupportAccessDto) {
    return this.svc.setSupportAccess(u.id, f, dto.enabled);
  }

  @Put('families/:familyId/support-help')
  supportHelp(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: SupportHelpDto) {
    return this.svc.setSupportHelp(u.id, f, dto.hours);
  }

  @Get('families/:familyId/support-help')
  supportHelpLog(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.supportHelpLog(u.id, f); }

  @Get('families/:familyId/children')
  children(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.listChildren(u.id, f); }

  @Post('families/:familyId/children')
  create(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: CreateChildDto) {
    return this.svc.createChild(u.id, f, dto);
  }

  @Get('children/:childId')
  get(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.getChild(u.id, c); }

  @Delete('children/:childId')
  del(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.deleteChild(u.id, c); }
}
