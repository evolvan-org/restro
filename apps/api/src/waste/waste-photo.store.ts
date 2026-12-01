import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { ScanImageType } from '../ai/storage/scan-image.store';

const EXTENSIONS: Record<ScanImageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Waste proof photos on the API server's disk (v1; single instance, `waste-photos` volume):
 * `<WASTE_PHOTO_DIR>/<restaurantId>/<entryId>.<ext>`. Kept with the entry; paths are built only from
 * validated UUIDs and a sniffed image type.
 */
@Injectable()
export class WastePhotoStore {
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = path.resolve(config.get<string>('WASTE_PHOTO_DIR') ?? './data/waste-photos');
  }

  private file(restaurantId: string, entryId: string, type: ScanImageType): string {
    if (!UUID.test(restaurantId) || !UUID.test(entryId)) throw new Error('Invalid photo path');
    return path.join(this.root, restaurantId, `${entryId}.${EXTENSIONS[type]}`);
  }

  async save(
    restaurantId: string,
    entryId: string,
    type: ScanImageType,
    data: Buffer,
  ): Promise<void> {
    const target = this.file(restaurantId, entryId, type);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data, { mode: 0o600 });
  }

  async read(restaurantId: string, entryId: string, type: ScanImageType): Promise<Buffer | null> {
    try {
      return await readFile(this.file(restaurantId, entryId, type));
    } catch {
      return null;
    }
  }

  async remove(restaurantId: string, entryId: string, type: ScanImageType): Promise<void> {
    await rm(this.file(restaurantId, entryId, type), { force: true });
  }
}
