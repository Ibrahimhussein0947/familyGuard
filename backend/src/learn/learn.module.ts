import { ArenaController } from './arena.controller';
import { ArenaService } from './arena.service';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';
import { PictureController } from './picture.controller';
import { Module } from '@nestjs/common';
import { AI_CLIENT } from '../ai/claude.client';
import { EMBEDDER, OllamaEmbedder } from '../ai/embedder';
import { MeaningSearch } from './meaning';
import { TRANSCRIBER, transcriberFromEnv } from './transcriber';
import { fetchLink, LINK_FETCHER } from './link-import';
import { aiFromEnv } from '../ai/ollama.client';
import { AcademicService } from './academic.service';
import { DatasetController } from './dataset.controller';
import { DatasetService } from './dataset.service';
import { QualityService } from './quality.service';
import { ShelfService } from './shelf.service';
import { SkillMapController } from './skill-map.controller';
import { CardsService } from './cards.service';
import { TargetService } from './target.service';
import { WishService } from './wish.service';
import { LearnController } from './learn.controller';
import { LearnService } from './learn.service';
import { LibraryController } from './library.controller';
import { PDF_READER, readPdf } from './pdf-reader';
import { StudyService } from './study.service';
import { ToolsController } from './tools.controller';
import { ToolsService } from './tools.service';
import { ScriptController } from './script.controller';
import { ScriptService } from './script.service';

@Module({
  controllers: [RoomsController, VaultController, ArenaController, PictureController, LearnController, LibraryController, SkillMapController, ToolsController, ScriptController, DatasetController],
  providers: [RoomsService, VaultService, ArenaService, LearnService, AcademicService, StudyService, ToolsService, ScriptService, DatasetService, QualityService, ShelfService, WishService, TargetService, CardsService, MeaningSearch, { provide: TRANSCRIBER, useFactory: () => transcriberFromEnv() }, { provide: LINK_FETCHER, useValue: fetchLink }, { provide: EMBEDDER, useFactory: () => OllamaEmbedder.fromEnv() }, { provide: AI_CLIENT, useFactory: () => aiFromEnv() }, { provide: PDF_READER, useValue: readPdf }],
})
export class LearnModule {}
