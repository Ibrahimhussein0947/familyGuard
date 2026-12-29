import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { AcademicService } from './academic.service';
import { AgreeDto, AskDto, CheerDto, DashboardQueryDto, GoalDto, GradeDto, PracticeAnswersDto, PracticeDto, ReportDto, RewardDto } from './learn.dto';
import { LearnService } from './learn.service';
import { ShelfService } from './shelf.service';
import { CardsService } from './cards.service';
import { TargetService } from './target.service';
import { TargetDto, WishDto } from './wish.dto';
import { WishService } from './wish.service';
import { CardReviewDto, CardsQueryDto, PlanDto, LessonQueryDto, PathQueryDto, StudiedDto, StartCheckDto, StartExamDto, StartPaperDto, SubmitExamDto } from './study.dto';
import { StudyService } from './study.service';

@Controller()
export class LearnController {
  constructor(private readonly svc: LearnService, private readonly academic: AcademicService, private readonly study: StudyService, private readonly shelf: ShelfService, private readonly wishes: WishService, private readonly targets: TargetService, private readonly cards: CardsService) {}

  @Get('device/learn') @UseGuards(DeviceAuthGuard)
  home(@CurrentDevice() d: AuthDevice) { return this.svc.home(d.childId); }

  @Get('device/learn/game-questions') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  gameQuestions(@CurrentDevice() d: AuthDevice) { return this.svc.gameQuestions(d.childId); }

  @Get('device/learn/membership') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  membership(@CurrentDevice() d: AuthDevice) { return this.svc.membership(d.childId); }

  @Post('device/learn/ask-parent') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 3, ttl: 60_000 } })
  askParent(@CurrentDevice() d: AuthDevice) { return this.svc.askParent(d.childId); }

  @Post('device/learn/ask-invite') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 3, ttl: 60_000 } })
  askInvite(@CurrentDevice() d: AuthDevice) { return this.svc.askInvite(d.childId); }

  @Put('device/learn/grade') @UseGuards(DeviceAuthGuard)
  grade(@CurrentDevice() d: AuthDevice, @Body() dto: GradeDto) { return this.svc.setGrade(d.childId, dto.grade); }

  @Post('device/learn/practice') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  practice(@CurrentDevice() d: AuthDevice, @Body() dto: PracticeDto) { return this.svc.practice(d.childId, dto); }

  @Post('device/learn/practice/:id/answers') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async answers(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PracticeAnswersDto) {
    const result = await this.svc.answer(d.childId, id, dto.answers);
    const { day } = await this.svc.studying(d.childId);
    return { ...result, newBadges: await this.study.award(d.childId, day) };
  }

  @Get('device/learn/exams') @UseGuards(DeviceAuthGuard)
  exams(@CurrentDevice() d: AuthDevice) { return this.study.exams(d.childId); }

  @Post('device/learn/exams/like-past') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  likePast(@CurrentDevice() d: AuthDevice, @Body() dto: CardsQueryDto) { return this.study.likePast(d.childId, dto); }

  @Post('device/learn/exams') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  startExam(@CurrentDevice() d: AuthDevice, @Body() dto: StartExamDto) { return this.study.start(d.childId, dto); }

  @Get('device/learn/path') @UseGuards(DeviceAuthGuard)
  path(@CurrentDevice() d: AuthDevice, @Query() q: PathQueryDto) { return this.study.path(d.childId, q); }

  @Get('device/learn/path/lesson') @UseGuards(DeviceAuthGuard)
  pathLesson(@CurrentDevice() d: AuthDevice, @Query() q: LessonQueryDto) { return this.study.lesson(d.childId, q); }

  @Post('device/learn/path/studied') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  pathStudied(@CurrentDevice() d: AuthDevice, @Body() dto: StudiedDto) { return this.study.studied(d.childId, dto); }

  @Post('device/learn/check') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  startCheck(@CurrentDevice() d: AuthDevice, @Body() dto: StartCheckDto) { return this.study.check(d.childId, dto); }

  @Post('device/learn/exams/:id/submit') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  submitExam(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitExamDto) { return this.study.submit(d.childId, id, dto.answers); }

  @Get('device/learn/wish') @UseGuards(DeviceAuthGuard)
  wish(@CurrentDevice() d: AuthDevice) { return this.wishes.get(d.childId); }

  @Put('device/learn/wish') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  setWish(@CurrentDevice() d: AuthDevice, @Body() dto: WishDto) { return this.wishes.set(d.childId, dto.wish); }

  @Get('device/learn/target') @UseGuards(DeviceAuthGuard)
  target(@CurrentDevice() d: AuthDevice) { return this.targets.get(d.childId); }

  @Put('device/learn/target') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  setTarget(@CurrentDevice() d: AuthDevice, @Body() dto: TargetDto) { return this.targets.set(d.childId, dto); }

  @Delete('device/learn/target') @UseGuards(DeviceAuthGuard)
  removeTarget(@CurrentDevice() d: AuthDevice) { return this.targets.remove(d.childId); }

  @Get('device/learn/cards') @UseGuards(DeviceAuthGuard)
  flashcards(@CurrentDevice() d: AuthDevice, @Query() q: CardsQueryDto) { return this.cards.today(d.childId, q.subject, q.language); }

  @Post('device/learn/cards/:id') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  reviewCard(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CardReviewDto) { return this.cards.review(d.childId, id, dto.knew); }

  @Get('device/learn/library') @UseGuards(DeviceAuthGuard)
  library(@CurrentDevice() d: AuthDevice) { return this.shelf.shelf(d.childId); }

  @Get('device/learn/library/:id') @UseGuards(DeviceAuthGuard)
  lesson(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.shelf.item(d.childId, id); }

  // a video player asks for a file a piece at a time
  @Get('device/learn/library/:id/media') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async media(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.shelf.media(d.childId, id);
    res.type(file.mime).sendFile(file.path);
  }

  @Post('device/learn/library/:id/studied') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  studied(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.shelf.studied(d.childId, id); }

  @Get('device/learn/papers') @UseGuards(DeviceAuthGuard)
  papers(@CurrentDevice() d: AuthDevice) { return this.study.papers(d.childId); }

  @Post('device/learn/papers/:id/start') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  startPaper(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartPaperDto) { return this.study.startPaper(d.childId, id, dto); }

  @Get('device/learn/plan') @UseGuards(DeviceAuthGuard)
  plan(@CurrentDevice() d: AuthDevice) { return this.study.plan(d.childId); }

  @Put('device/learn/plan') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  savePlan(@CurrentDevice() d: AuthDevice, @Body() dto: PlanDto) { return this.study.savePlan(d.childId, dto); }

  @Get('device/learn/badges') @UseGuards(DeviceAuthGuard)
  badges(@CurrentDevice() d: AuthDevice) { return this.study.badges(d.childId); }

  @Post('device/learn/ask') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  ask(@CurrentDevice() d: AuthDevice, @Body() dto: AskDto) { return this.svc.ask(d.childId, dto); }

  @Post('device/learn/report') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  report(@CurrentDevice() d: AuthDevice, @Body() dto: ReportDto) { return this.svc.reportAnswer(d.childId, dto); }

  @Post('device/learn/goals/agree') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  agree(@CurrentDevice() d: AuthDevice, @Body() dto: AgreeDto) { return this.svc.agree(d.childId, dto.subject); }

  @Get('children/:childId/learn/dashboard') @UseGuards(UserAuthGuard)
  async dashboard(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query() q: DashboardQueryDto) {
    const dashboard = await this.academic.dashboard(u.id, c, q.period ?? 'week'); // checks the parent may see this child
    return { ...dashboard, wish: await this.wishes.progress(c, new Date()), target: await this.targets.progress(c, new Date()) };
  }

  @Put('children/:childId/learn/goals') @UseGuards(UserAuthGuard)
  goal(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: GoalDto) { return this.academic.setGoal(u.id, c, dto.subject, dto.setsPerWeek); }

  @Put('children/:childId/learn/cheer') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  cheer(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: CheerDto) { return this.academic.cheer(u.id, c, dto.message); }

  @Post('children/:childId/learn/rewards') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  reward(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: RewardDto) { return this.academic.reward(u.id, c, dto.minutes, dto.note); }

  @Get('children/:childId/learn') @UseGuards(UserAuthGuard)
  progress(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.progress(u.id, c); }
}
