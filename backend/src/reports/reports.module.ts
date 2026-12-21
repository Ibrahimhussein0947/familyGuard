import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { PeriodSummaryService } from './period-summary.service';
import { WeeklySummaryService } from './weekly-summary.service';

@Module({ controllers: [ReportsController], providers: [ReportsService, WeeklySummaryService, PeriodSummaryService], exports: [ReportsService] })
export class ReportsModule {}
