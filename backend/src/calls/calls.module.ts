import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({ imports: [CommandsModule], controllers: [CallsController], providers: [CallsService], exports: [CallsService] })
export class CallsModule {}
