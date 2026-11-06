import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { ScreenTimeController } from './screen-time.controller';
import { ScreenTimeService } from './screen-time.service';

@Module({ imports: [CommandsModule], controllers: [ScreenTimeController], providers: [ScreenTimeService] })
export class ScreenTimeModule {}
