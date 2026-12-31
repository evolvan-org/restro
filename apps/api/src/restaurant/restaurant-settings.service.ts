import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type DayClosingSettingsResponse,
  DEFAULT_PEG_PRESETS_ML,
  type DispatchSettings,
  type FloorBoardSettingsResponse,
  type PegPresetsResponse,
  pegPresetsSchema,
  type RestaurantLogoResponse,
  type RestaurantSettingsResponse,
  type UpdateDayClosingSettingsRequest,
  type UpdateFloorBoardSettingsRequest,
  type UpdatePegPresetsRequest,
  type UpdateRestaurantSettingsRequest,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { toAddressColumns, toAddressDetails } from './restaurant-address';
import {
  type DayClosingSettingsRecord,
  type DispatchSettingsRecord,
  type RestaurantSettingsRecord,
  RestaurantSettingsRepository,
} from './restaurant-settings.repository';

@Injectable()
export class RestaurantSettingsService {
  constructor(private readonly repository: RestaurantSettingsRepository) {}

  async logo(actor: Actor): Promise<RestaurantLogoResponse> {
    const record = await this.repository.findLogo(actor.restaurantId);
    if (!record?.data || !record.mimeType) return { logo: null };
    const mimeType = record.mimeType;
    if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp')
      return { logo: null };
    return { logo: { mimeType, data: Buffer.from(record.data).toString('base64') } };
  }

  async setLogo(actor: Actor, input: RestaurantLogoResponse): Promise<RestaurantLogoResponse> {
    if (!input.logo) {
      await this.repository.saveLogo(actor.restaurantId, null, null);
      return input;
    }
    const { data, mimeType } = input.logo;
    const image = Buffer.from(data, 'base64');
    const header = image.subarray(0, 12);
    const valid =
      mimeType === 'image/png'
        ? header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        : mimeType === 'image/jpeg'
          ? header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
          : header.subarray(0, 4).toString() === 'RIFF' &&
            header.subarray(8, 12).toString() === 'WEBP';
    if (
      !valid ||
      image.length > 512_000 ||
      image.length < 16 ||
      image.toString('base64') !== data
    ) {
      throw new BadRequestException('Choose a PNG, JPEG or WebP image under 512 KB');
    }
    await this.repository.saveLogo(actor.restaurantId, mimeType, image);
    return input;
  }

  async get(actor: Actor): Promise<RestaurantSettingsResponse> {
    const settings = await this.repository.findById(actor.restaurantId);
    return toResponse(settings);
  }

  /** REST-150: the floor board's table-status timings. */
  async floorBoard(actor: Actor): Promise<FloorBoardSettingsResponse> {
    const settings = await this.repository.findFloorBoardSettings(actor.restaurantId);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return settings;
  }

  async updateFloorBoard(
    actor: Actor,
    input: UpdateFloorBoardSettingsRequest,
  ): Promise<FloorBoardSettingsResponse> {
    const settings = await this.repository.updateFloorBoardSettings(actor.restaurantId, input);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return settings;
  }

  /** REST-158: the liquor peg sizes the bottle-to-peg wizard offers. */
  async pegPresets(actor: Actor): Promise<PegPresetsResponse> {
    const settings = await this.repository.findPegPresets(actor.restaurantId);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return { pegPresets: toPegPresets(settings.pegPresets) };
  }

  /** Changing the presets never rewrites the portions of items already set up. */
  async updatePegPresets(
    actor: Actor,
    input: UpdatePegPresetsRequest,
  ): Promise<PegPresetsResponse> {
    const settings = await this.repository.updatePegPresets(actor.restaurantId, input.pegPresets);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return { pegPresets: toPegPresets(settings.pegPresets) };
  }

  /** REST-131: when the business day rolls over and the cash-variance alert level. */
  async dayClosing(actor: Actor): Promise<DayClosingSettingsResponse> {
    const settings = await this.repository.findDayClosingSettings(actor.restaurantId);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return toDayClosingResponse(settings);
  }

  async updateDayClosing(
    actor: Actor,
    input: UpdateDayClosingSettingsRequest,
  ): Promise<DayClosingSettingsResponse> {
    const settings = await this.repository.updateDayClosingSettings(actor.restaurantId, {
      dayClosingCutoffMinute: input.cutoffMinute,
      dayClosingVarianceAlert: input.cashVarianceAlert,
    });
    if (!settings) throw new NotFoundException('Restaurant not found');
    return toDayClosingResponse(settings);
  }

  /** REST-180: which stations' ready tickets go through the Dispatch screen. */
  async dispatch(actor: Actor): Promise<DispatchSettings> {
    const settings = await this.repository.findDispatchSettings(actor.restaurantId);
    if (!settings) throw new NotFoundException('Restaurant not found');
    return toDispatchResponse(settings);
  }

  async updateDispatch(actor: Actor, input: DispatchSettings): Promise<DispatchSettings> {
    const settings = await this.repository.updateDispatchSettings(actor.restaurantId, {
      dispatchKitchenEnabled: input.kitchenEnabled,
      dispatchBarEnabled: input.barEnabled,
    });
    if (!settings) throw new NotFoundException('Restaurant not found');
    return toDispatchResponse(settings);
  }

  async update(
    actor: Actor,
    input: UpdateRestaurantSettingsRequest,
  ): Promise<RestaurantSettingsResponse> {
    if (input.targetFoodCostMin !== undefined || input.targetFoodCostMax !== undefined) {
      const current = await this.repository.findById(actor.restaurantId);
      const min = input.targetFoodCostMin ?? current?.targetFoodCostMin.toNumber() ?? 30;
      const max = input.targetFoodCostMax ?? current?.targetFoodCostMax.toNumber() ?? 35;
      if (min > max) {
        throw new BadRequestException('The lower food-cost target must not exceed the upper one');
      }
    }
    const { addressDetails, ...details } = input;
    const settings = await this.repository.update(actor.restaurantId, {
      ...details,
      ...(addressDetails && toAddressColumns(addressDetails)),
    });
    return toResponse(settings);
  }
}

function toDayClosingResponse(settings: DayClosingSettingsRecord): DayClosingSettingsResponse {
  return {
    cutoffMinute: settings.dayClosingCutoffMinute,
    cashVarianceAlert: settings.dayClosingVarianceAlert.toFixed(2),
  };
}

function toDispatchResponse(settings: DispatchSettingsRecord): DispatchSettings {
  return {
    kitchenEnabled: settings.dispatchKitchenEnabled,
    barEnabled: settings.dispatchBarEnabled,
  };
}

/** Stored presets, or the defaults when unset or no longer valid. */
export function toPegPresets(stored: Prisma.JsonValue | null): number[] {
  const parsed = pegPresetsSchema.safeParse(stored);
  return parsed.success ? parsed.data : [...DEFAULT_PEG_PRESETS_ML];
}

function toResponse(settings: RestaurantSettingsRecord | null): RestaurantSettingsResponse {
  if (!settings) throw new NotFoundException('Restaurant not found');

  const { addressLine1, addressLine2, addressDistrict, addressStateCode, addressPincode, ...rest } =
    settings;
  return {
    ...rest,
    addressDetails: toAddressDetails({
      addressLine1,
      addressLine2,
      addressDistrict,
      addressStateCode,
      addressPincode,
    }),
    defaultGstRate: settings.defaultGstRate.toNumber(),
    liquorVatRate: settings.liquorVatRate.toNumber(),
    maxDiscountPercent: settings.maxDiscountPercent.toNumber(),
    serviceChargePercent: settings.serviceChargePercent.toNumber(),
    targetFoodCostMin: settings.targetFoodCostMin.toNumber(),
    targetFoodCostMax: settings.targetFoodCostMax.toNumber(),
    pegPresets: toPegPresets(settings.pegPresets),
  };
}
