import { Module } from '@nestjs/common';
import { SafetyModule } from '../safety/safety.module';
import { LocationController } from './location.controller';
import { LocationService } from './location.service';

@Module({ imports: [SafetyModule], controllers: [LocationController], providers: [LocationService] })
export class LocationModule {}
