import { Module } from '@nestjs/common';
import { SafetyModule } from '../safety/safety.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';

@Module({ imports: [SafetyModule], controllers: [DevicesController], providers: [DevicesService] })
export class DevicesModule {}
