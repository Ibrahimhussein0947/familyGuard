import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { SafetyModule } from '../safety/safety.module';
import { ScreenTimeController } from './screen-time.controller';
import { ScreenTimeService } from './screen-time.service';

@Module({ imports: [CommandsModule, SafetyModule], controllers: [ScreenTimeController], providers: [ScreenTimeService] })
export class ScreenTimeModule {}
