import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.validation';
import { WhatsAppDeliveryError } from './whatsapp.types';

const PREFIX = 'v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts restaurants' WhatsApp access tokens at rest with AES-256-GCM.
 * Stored format: `v1:<base64(iv | tag | ciphertext)>`. A value without the prefix is treated as
 * a plaintext token (set by hand during early testing) and used as-is.
 */
@Injectable()
export class WaTokenCipher {
  private readonly key: Buffer | null;

  constructor(config: ConfigService<Env, false>) {
    const hex = config.get<string>('WA_TOKEN_ENCRYPTION_KEY');
    this.key = hex ? Buffer.from(hex, 'hex') : null;
  }

  get configured(): boolean {
    return this.key !== null;
  }

  encrypt(token: string): string {
    if (!this.key) throw new Error('WA_TOKEN_ENCRYPTION_KEY is not set');
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  }

  /** Throws WhatsAppDeliveryError so best-effort senders log it instead of failing the caller. */
  decrypt(stored: string): string {
    if (!stored.startsWith(PREFIX)) return stored;
    if (!this.key) throw new WhatsAppDeliveryError(undefined, 'TOKEN_KEY_MISSING');
    try {
      const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, IV_BYTES));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([
        decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new WhatsAppDeliveryError(undefined, 'TOKEN_UNREADABLE');
    }
  }
}
