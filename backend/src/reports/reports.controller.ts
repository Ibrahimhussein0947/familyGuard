import { Controller, Get, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { renderReportPdf } from './pdf';
import { PeriodReport, ReportsService } from './reports.service';

@Controller()
@UseGuards(UserAuthGuard)
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  /** `date` is the wanted day (YYYY-MM-DD). */
  @Get('children/:childId/reports/day')
  daily(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('date') date: string) { return this.svc.daily(u.id, c, date); }

  @Get('children/:childId/reports/day.pdf')
  async dailyPdf(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('date') date: string, @Res() res: Response) {
    return this.send(res, await this.svc.daily(u.id, c, date));
  }

  /** `date` is any day inside the wanted week; the week runs Monday to Sunday. */
  @Get('children/:childId/reports/weekly')
  weekly(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('date') date: string) { return this.svc.weekly(u.id, c, date); }

  @Get('children/:childId/reports/monthly')
  monthly(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('month') month: string) { return this.svc.monthly(u.id, c, month); }

  @Get('children/:childId/reports/weekly.pdf')
  async weeklyPdf(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('date') date: string, @Res() res: Response) {
    return this.send(res, await this.svc.weekly(u.id, c, date));
  }

  @Get('children/:childId/reports/monthly.pdf')
  async monthlyPdf(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('month') month: string, @Res() res: Response) {
    return this.send(res, await this.svc.monthly(u.id, c, month));
  }

  private async send(res: Response, r: PeriodReport) {
    const pdf = await renderReportPdf(r);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="familyguard-${r.kind.toLowerCase()}-${r.from}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  }
}
