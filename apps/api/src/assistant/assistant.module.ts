import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { AssistantController } from './assistant.controller';
import { ASSISTANT_MODEL, AssistantService } from './assistant.service';
import { AssistantMissesRepository, AssistantMissesSweeper } from './assistant-misses';
import { assistantModel } from './assistant-model';
import { AssistantThreadsRepository } from './assistant-threads.repository';
import { AssistantUsageService } from './assistant-usage.service';
import { AssistantToolsRepository } from './tools/assistant-tools.repository';

/** Chotu, the read-only data assistant (REST-156). */
@Module({
  imports: [DatabaseModule, AuthorizationModule],
  controllers: [AssistantController],
  providers: [
    { provide: ASSISTANT_MODEL, useFactory: assistantModel, inject: [ConfigService] },
    AssistantService,
    AssistantThreadsRepository,
    AssistantUsageService,
    AssistantToolsRepository,
    AssistantMissesRepository,
    AssistantMissesSweeper,
  ],
})
export class AssistantModule {}
