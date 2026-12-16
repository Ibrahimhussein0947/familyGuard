import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { AnswerDto } from './learning.dto';
import { LearningService } from './learning.service';

@Controller()
@UseGuards(UserAuthGuard)
export class LearningController {
  constructor(private readonly svc: LearningService) {}

  @Get('learning/subjects') subjects() { return this.svc.subjects(); }
  @Get('learning/subjects/:subjectId') subject(@Param('subjectId', ParseUUIDPipe) s: string) { return this.svc.subject(s); }

  @Get('children/:childId/learning/subjects/:subjectId/mastery')
  mastery(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Param('subjectId', ParseUUIDPipe) s: string) { return this.svc.mastery(u.id, c, s); }

  @Get('children/:childId/learning/subjects/:subjectId/next')
  next(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Param('subjectId', ParseUUIDPipe) s: string) { return this.svc.next(u.id, c, s); }

  @Get('children/:childId/learning/concepts/:conceptId/question')
  question(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Param('conceptId', ParseUUIDPipe) k: string) { return this.svc.question(u.id, c, k); }

  @Post('children/:childId/learning/answers') @HttpCode(200)
  answer(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: AnswerDto) { return this.svc.answer(u.id, c, dto); }
}
