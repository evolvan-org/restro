import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.validation';
import { FakeWhatsAppAdapter } from './fake-whatsapp.adapter';
import { MetaCloudApiAdapter } from './meta-cloud-api.adapter';
import { MetaGraphClient } from './meta-graph.client';
import { WaTokenCipher } from './wa-token-cipher';
import { WhatsAppService } from './whatsapp.service';
import { WHATSAPP_ADAPTER } from './whatsapp.types';

@Module({
  providers: [
    FakeWhatsAppAdapter,
    {
      provide: MetaCloudApiAdapter,
      useFactory: (config: ConfigService<Env, false>) => {
        const version = config.get<string>('WA_API_VERSION') ?? 'v21.0';
        const useSamples = config.get<string>('WA_USE_SAMPLE_TEMPLATES') === 'true';
        return new MetaCloudApiAdapter(version, useSamples);
      },
      inject: [ConfigService],
    },
    {
      provide: WHATSAPP_ADAPTER,
      useFactory: (
        config: ConfigService<Env, false>,
        fake: FakeWhatsAppAdapter,
        meta: MetaCloudApiAdapter,
      ) => {
        const provider = config.get<string>('WA_PROVIDER') ?? 'fake';
        return provider === 'meta' ? meta : fake;
      },
      inject: [ConfigService, FakeWhatsAppAdapter, MetaCloudApiAdapter],
    },
    WhatsAppService,
    WaTokenCipher,
    MetaGraphClient,
  ],
  exports: [WhatsAppService, WaTokenCipher, MetaGraphClient],
})
export class WhatsAppModule {}
