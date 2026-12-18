import { Module } from '@nestjs/common';
import { SafetyModule } from '../safety/safety.module';
import { CommandsController } from './commands.controller';
import { CommandsService } from './commands.service';
import { JobsService } from './jobs.service';

@Module({ imports: [SafetyModule], controllers: [CommandsController], providers: [CommandsService, JobsService], exports: [CommandsService] })
export class CommandsModule {}
