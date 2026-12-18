import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { SafetyModule } from '../safety/safety.module';
import { FindPhoneController } from './find.controller';
import { FindJobsService } from './find-jobs.service';
import { FindPhoneService } from './find.service';

@Module({ imports: [CommandsModule, SafetyModule], controllers: [FindPhoneController], providers: [FindPhoneService, FindJobsService], exports: [FindPhoneService] })
export class FindModule {}
