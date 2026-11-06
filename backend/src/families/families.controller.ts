import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { CreateChildDto } from './families.dto';
import { FamiliesService } from './families.service';

@Controller()
@UseGuards(UserAuthGuard)
export class FamiliesController {
  constructor(private readonly svc: FamiliesService) {}

  @Get('families') list(@CurrentUser() u: AuthUser) { return this.svc.listFamilies(u.id); }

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
