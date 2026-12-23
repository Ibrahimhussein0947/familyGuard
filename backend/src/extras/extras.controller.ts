import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { ChildExtrasDto, ContactAskDto, ContactDecisionDto, PhoneFreeDto, PledgeDto, QuizAnswersDto } from './extras.dto';
import { ExtrasService } from './extras.service';

@Controller()
export class ExtrasController {
  constructor(private readonly svc: ExtrasService) {}

  @Post('device/contact-requests') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  askContact(@CurrentDevice() d: AuthDevice, @Body() dto: ContactAskDto) { return this.svc.askContact(d.childId, dto); }

  @Get('children/:childId/contact-requests') @UseGuards(UserAuthGuard)
  contactRequests(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.contactRequests(u.id, c); }

  @Post('contact-requests/:id/decision') @HttpCode(200) @UseGuards(UserAuthGuard)
  decideContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContactDecisionDto) { return this.svc.decideContact(u.id, id, dto.approve); }

  @Post('device/quiz') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  quiz(@CurrentDevice() d: AuthDevice) { return this.svc.newQuiz(d.childId); }

  @Post('device/quiz/:id/answers') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  answers(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QuizAnswersDto) { return this.svc.answer(d.childId, id, dto.answers); }

  @Get('families/:familyId/phone-free') @UseGuards(UserAuthGuard)
  phoneFree(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.phoneFree(u.id, f); }

  @Put('families/:familyId/phone-free') @UseGuards(UserAuthGuard)
  setPhoneFree(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: PhoneFreeDto) { return this.svc.setPhoneFree(u.id, f, dto); }

  @Post('families/:familyId/phone-free/today') @HttpCode(200) @UseGuards(UserAuthGuard)
  pledge(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: PledgeDto) { return this.svc.pledge(u.id, f, dto.kept); }

  @Get('children/:childId/extras') @UseGuards(UserAuthGuard)
  extras(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.childExtras(u.id, c); }

  @Put('children/:childId/extras') @UseGuards(UserAuthGuard)
  setExtras(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: ChildExtrasDto) { return this.svc.setChildExtras(u.id, c, dto); }
}
