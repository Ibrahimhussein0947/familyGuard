import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { RestrictionsController } from './restrictions.controller';
import { RestrictionsService } from './restrictions.service';

@Module({ imports: [CommandsModule], controllers: [RestrictionsController], providers: [RestrictionsService], exports: [RestrictionsService] })
export class RestrictionsModule {}
