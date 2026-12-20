import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { MediaCrypto } from './media-crypto';
import { RemoteCameraController } from './remote-camera.controller';
import { RemoteCameraService } from './remote-camera.service';

@Module({ imports: [CommandsModule], controllers: [RemoteCameraController], providers: [RemoteCameraService, MediaCrypto], exports: [RemoteCameraService] })
export class RemoteCameraModule {}
