import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController, AdminLoginController } from './admin/admin.controller';
import { AnnouncementsController } from './admin/announcements.controller';
import { AnnouncementsService } from './admin/announcements.service';
import { MAILER, SmtpMailer } from './common/mail.client';
import { AdminAuthGuard } from './admin/admin.guard';
import { AdminService } from './admin/admin.service';
import { PlansController } from './admin/plans.controller';
import { AuthModule } from './auth/auth.module';
import { CommandsModule } from './commands/commands.module';
import { CommonModule } from './common/common.module';
import { DevicesModule } from './devices/devices.module';
import { FamiliesModule } from './families/families.module';
import { RestrictionsModule } from './restrictions/restrictions.module';
import { RetentionModule } from './retention/retention.module';
import { ScreenTimeModule } from './screen-time/screen-time.module';
import { ReportsModule } from './reports/reports.module';
import { InsightsModule } from './insights/insights.module';
import { LocationModule } from './location/location.module';
import { SafetyModule } from './safety/safety.module';
import { AiModule } from './ai/ai.module';
import { FindModule } from './find/find.module';
import { CamerasModule } from './cameras/cameras.module';
import { WebProtectionModule } from './web-protection/web-protection.module';
import { RemoteCameraModule } from './remote-camera/remote-camera.module';
import { CallsModule } from './calls/calls.module';
import { ExtrasModule } from './extras/extras.module';
import { LearnModule } from './learn/learn.module';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { ManualPaymentService } from './billing/manual-payment.service';
import { CheckoutController } from './billing/checkout.controller';
import { CheckoutService } from './billing/checkout.service';
import { TelebirrClient } from './billing/telebirr.client';
import { AdminComplaintsController, ChildComplaintsController, ParentComplaintsController } from './complaints/complaints.controller';
import { ComplaintsService } from './complaints/complaints.service';
import { StaffAlertService } from './complaints/staff-alert.service';

import { ReleaseController } from './devices/release.controller';
import { ReleaseService } from './devices/release.service';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 300 }], // baseline per IP; sensitive routes set tighter limits
      skipIf: () => process.env.FG_DISABLE_THROTTLE === '1',
    }),
    ScheduleModule.forRoot(),
    CommonModule, RetentionModule, AuthModule, FamiliesModule, DevicesModule, CommandsModule, RestrictionsModule, ScreenTimeModule, ReportsModule, InsightsModule, LocationModule, SafetyModule, FindModule, AiModule, CamerasModule, WebProtectionModule, RemoteCameraModule, CallsModule, ExtrasModule, LearnModule,
  ],
  controllers: [AdminController, AdminLoginController, PlansController, ParentComplaintsController, ChildComplaintsController, AdminComplaintsController, BillingController, CheckoutController, ReleaseController, AnnouncementsController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }, AdminService, AdminAuthGuard, ReleaseService, ComplaintsService, StaffAlertService, BillingService, ManualPaymentService, CheckoutService, TelebirrClient, AnnouncementsService, { provide: MAILER, useFactory: () => SmtpMailer.fromEnv() }],
})
export class AppModule {}
