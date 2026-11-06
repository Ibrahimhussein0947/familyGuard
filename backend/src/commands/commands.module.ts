import { Module } from '@nestjs/common';
import { CommandsController } from './commands.controller';
import { CommandsService } from './commands.service';
import { JobsService } from './jobs.service';

@Module({ controllers: [CommandsController], providers: [CommandsService, JobsService], exports: [CommandsService] })
export class CommandsModule {}
