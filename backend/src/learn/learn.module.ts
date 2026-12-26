import { PictureController } from './picture.controller';
import { Module } from '@nestjs/common';
import { AI_CLIENT } from '../ai/claude.client';
import { aiFromEnv } from '../ai/ollama.client';
import { AcademicService } from './academic.service';
import { DatasetController } from './dataset.controller';
import { DatasetService } from './dataset.service';
import { QualityService } from './quality.service';
import { ShelfService } from './shelf.service';
import { SkillMapController } from './skill-map.controller';
import { WishService } from './wish.service';
import { LearnController } from './learn.controller';
import { LearnService } from './learn.service';
import { LibraryController } from './library.controller';
import { PDF_READER, readPdf } from './pdf-reader';
import { StudyService } from './study.service';
import { ToolsController } from './tools.controller';
import { ToolsService } from './tools.service';

@Module({
  controllers: [PictureController, LearnController, LibraryController, SkillMapController, ToolsController, DatasetController],
  providers: [LearnService, AcademicService, StudyService, ToolsService, DatasetService, QualityService, ShelfService, WishService, { provide: AI_CLIENT, useFactory: () => aiFromEnv() }, { provide: PDF_READER, useValue: readPdf }],
})
export class LearnModule {}
