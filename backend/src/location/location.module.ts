import { Module } from '@nestjs/common';
import { SafetyModule } from '../safety/safety.module';
import { LocationController } from './location.controller';
import { LocationCheckinService } from './location-checkin.service';
import { LocationService } from './location.service';

@Module({ imports: [SafetyModule], controllers: [LocationController], providers: [LocationService, LocationCheckinService] })
export class LocationModule {}
