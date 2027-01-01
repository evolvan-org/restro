import 'reflect-metadata';

import { Feature } from '@rms/entitlements';

import { AiController } from '../../ai/ai.controller';
import { AssistantController } from '../../assistant/assistant.controller';
import { LossController } from '../../loss/loss.controller';
import { LossSettingsController } from '../../loss/loss-settings.controller';
import { MarginsController } from '../../menu/margins.controller';
import { OperatingTasksController } from '../../operating-tasks/operating-tasks.controller';
import { QrOrdersController } from '../../qr-ordering/qr-orders.controller';
import { WhatsAppSettingsController } from '../../restaurant/whatsapp-settings.controller';
import { InventoryController } from '../../stock/inventory.controller';
import { StockItemsController } from '../../stock/stock-items.controller';
import { StockCountsController } from '../../stock-counts/stock-counts.controller';
import { ThermalPrintingController } from '../../thermal-printing/thermal-printing.controller';
import { OwnerWhatsAppController } from '../../users/profile/owner-whatsapp.controller';
import { VoidReasonsController, VoidsController } from '../../voids/voids.controller';
import { WasteController } from '../../waste/waste.controller';
import { FeatureGuard } from './feature.guard';
import { REQUIRED_FEATURE_KEY } from './require-feature.decorator';

const GUARDS_METADATA = '__guards__';

/** Every add-on controller and the module that gates it (REST-166). */
const GATED: ReadonlyArray<[controller: object, feature: Feature]> = [
  [QrOrdersController, Feature.QR_ORDERING],
  [ThermalPrintingController, Feature.THERMAL_PRINTING],
  [InventoryController, Feature.INVENTORY],
  [StockItemsController, Feature.INVENTORY],
  [StockCountsController, Feature.INVENTORY],
  [MarginsController, Feature.MARGINS],
  [WasteController, Feature.WASTE],
  [OperatingTasksController, Feature.OPERATING_TASKS],
  [WhatsAppSettingsController, Feature.WHATSAPP],
  [OwnerWhatsAppController, Feature.WHATSAPP],
  [LossController, Feature.LOSS_DETECTIVE],
  [LossSettingsController, Feature.LOSS_DETECTIVE],
  [AiController, Feature.AI_SCANS],
  [AssistantController, Feature.AI_ASSISTANT],
  [VoidReasonsController, Feature.VOID_CONTROLS],
];

describe('feature gating coverage', () => {
  it.each(
    GATED.map(([controller, feature]) => [
      (controller as { name: string }).name,
      controller,
      feature,
    ]),
  )('%s requires its feature and runs FeatureGuard', (_name, controller, feature) => {
    expect(Reflect.getMetadata(REQUIRED_FEATURE_KEY, controller)).toEqual([feature]);
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toContain(FeatureGuard);
  });

  it('keeps order void actions core', () => {
    expect(Reflect.getMetadata(REQUIRED_FEATURE_KEY, VoidsController)).toBeUndefined();
  });
});
