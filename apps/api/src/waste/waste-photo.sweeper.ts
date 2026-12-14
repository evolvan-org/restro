import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { WasteService } from './waste.service';

const SWEEP_INTERVAL_MS = 15 * 60_000;

/**
 * Waste logged from a display without a camera may get its photo later (REST-151). Once the
 * restaurant's day has ended, entries still without one go to review and managers are told.
 */
@Injectable()
export class WastePhotoSweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WastePhotoSweeper.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly waste: WasteService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
    void this.sweep();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<number> {
    try {
      const moved = await this.waste.sweepMissingPhotos();
      if (moved) this.logger.log(`Moved ${moved} waste entr(ies) without a photo to review`);
      return moved;
    } catch (error) {
      this.logger.warn('Waste photo sweep failed', errorDiagnostics(error));
      return 0;
    }
  }
}
