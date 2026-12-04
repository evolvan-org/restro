'use client';

import type {
  ItemVoid,
  WasteEntry,
  WasteEstimateRequest,
  WasteItem,
  WasteOptionsResponse,
} from '@rms/api-contract';
import { useEffect, useMemo, useRef, useState } from 'react';

import useDebouncedValue from '@/hooks/useDebouncedValue';
import { getApiErrorMessage } from '@/lib/api-error';
import { prepareWastePhoto, takePendingWastePhoto } from '@/lib/waste-photo';
import { useLogWaste, useWasteEstimate, useWasteOptions } from '@/services/api/requests/waste';

import { rupees } from './waste-ui';

export type Dish = WasteOptionsResponse['dishes'][number];
export type Ingredient = WasteOptionsResponse['ingredients'][number];
export type Picked = { kind: 'DISH'; dish: Dish } | { kind: 'INGREDIENT'; ingredient: Ingredient };
export type Step = 'camera' | 'item' | 'details' | 'result';
export type IngredientUnit = 'G' | 'KG' | 'ML' | 'L' | 'UNIT';
export type UnitOption = { value: IngredientUnit; label: string };

const trim = (value: string): string => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/**
 * Units an ingredient can be logged in. Liquids with a size per unit work both ways: bottles of a
 * spirit stocked in ml, and ml / L of a drink stocked as bottles or cans.
 */
export function unitsFor(ingredient: Pick<Ingredient, 'baseUnit' | 'unitVolumeMl'>): UnitOption[] {
  const sized = Boolean(ingredient.unitVolumeMl && Number(ingredient.unitVolumeMl) > 0);
  if (ingredient.baseUnit === 'G') {
    return [
      { value: 'KG', label: 'kg' },
      { value: 'G', label: 'g' },
    ];
  }
  if (ingredient.baseUnit === 'ML') {
    return [
      { value: 'L', label: 'L' },
      { value: 'ML', label: 'ml' },
      ...(sized ? [{ value: 'UNIT' as const, label: 'units' }] : []),
    ];
  }
  return [
    { value: 'UNIT', label: 'units' },
    ...(sized
      ? [
          { value: 'ML' as const, label: 'ml' },
          { value: 'L' as const, label: 'L' },
        ]
      : []),
  ];
}

/** "1 unit = 750 ml" under the unit choice for sized liquids. */
export function unitSizeHint(ingredient: Pick<Ingredient, 'unitVolumeMl'>): string | null {
  return ingredient.unitVolumeMl ? `1 unit = ${trim(ingredient.unitVolumeMl)} ml` : null;
}

const PER_UNIT: Record<Ingredient['baseUnit'], { factor: number; label: string }> = {
  G: { factor: 1000, label: 'kg' },
  ML: { factor: 1000, label: 'L' },
  UNIT: { factor: 1, label: 'unit' },
};

export const validQuantity = (value: string): boolean =>
  /^\d{1,7}(?:\.\d{1,3})?$/.test(value) && Number(value) > 0;

export type CatalogEntry = {
  key: string;
  kind: 'DISH' | 'INGREDIENT';
  name: string;
  detail: string;
  recent: number;
  disabled?: string;
  pick: Picked;
};

/**
 * State and actions of a waste log, shared by the phone flow (steps) and the PC layout (one page).
 * The estimate runs whenever an item, a quantity and a reason are chosen (`estimating`).
 */
export default function useWasteLogForm({
  enabled,
  estimating,
  fromVoid = null,
}: {
  enabled: boolean;
  /** Whether the current layout shows the estimate (phones: on the quantity step). */
  estimating: (step: Step) => boolean;
  /** REST-115: logging a dish voided after cooking started; dish and quantity come from it. */
  fromVoid?: ItemVoid | null;
}) {
  const options = useWasteOptions(enabled);
  const [step, setStep] = useState<Step>('camera');
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [search, setSearch] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<IngredientUnit>('KG');
  const [variantId, setVariantId] = useState<string | undefined>();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [result, setResult] = useState<WasteEntry | null>(null);
  const logWaste = useLogWaste();

  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);

  /** Prepares a picked photo, then moves to `next` (the item list unless one is already chosen). */
  const onPhoto = async (file: File | undefined, next?: Step) => {
    if (!file) return;
    setPreparing(true);
    setPhotoError(null);
    try {
      const prepared = await prepareWastePhoto(file);
      setPhoto(prepared);
      setStep(next ?? (picked ? 'details' : 'item'));
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Could not read the photo.');
      setStep((current) => (current === 'item' || current === 'details' ? current : 'camera'));
    } finally {
      setPreparing(false);
    }
  };

  // A photo picked from a "Log waste" menu elsewhere continues here.
  const handedOff = useRef(false);
  useEffect(() => {
    if (handedOff.current) return;
    handedOff.current = true;
    const file = takePendingWastePhoto();
    if (file) void onPhoto(file, 'item');
    // Runs once on arrival; onPhoto only reads state setters for this case.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A voided dish arrives pre-filled: its dish, portion and quantity, and the "Order voided" reason.
  const prefilled = useRef(false);
  useEffect(() => {
    if (!fromVoid || !options.data || prefilled.current) return;
    prefilled.current = true;
    const dish = options.data.dishes.find((entry) => entry.id === fromVoid.menuItemId);
    if (dish) {
      setPicked({ kind: 'DISH', dish });
      setVariantId(fromVoid.variantId ?? dish.variants.at(-1)?.id);
      setQuantity(String(fromVoid.quantity));
    }
    const reason =
      options.data.reasons.find((entry) => entry.isActive && entry.name === 'Order voided') ??
      options.data.reasons.find((entry) => entry.isActive);
    if (reason) setReasonId(reason.id);
  }, [fromVoid, options.data]);

  const item: WasteItem | null = useMemo(() => {
    if (!picked || !validQuantity(quantity)) return null;
    if (picked.kind === 'DISH') {
      if (picked.dish.variants.length && !variantId) return null;
      return { subject: 'DISH', menuItemId: picked.dish.id, variantId, quantity };
    }
    return { subject: 'INGREDIENT', stockItemId: picked.ingredient.id, quantity, unit };
  }, [picked, quantity, variantId, unit]);
  const request: WasteEstimateRequest | null =
    estimating(step) && item && reasonId && !result
      ? { item, reasonId, ...(fromVoid && { kotItemVoidId: fromVoid.id }) }
      : null;
  const debounced = useDebouncedValue(request, 300);
  const estimate = useWasteEstimate(debounced);

  const catalog: CatalogEntry[] = useMemo(
    () => [
      ...(options.data?.dishes ?? []).map((dish) => ({
        key: `d-${dish.id}`,
        kind: 'DISH' as const,
        name: dish.name,
        detail: `Dish${dish.portionCost ? ` · ${rupees(dish.portionCost)} a portion` : ''}`,
        recent: dish.recentCount,
        disabled: dish.hasRecipe ? undefined : 'No recipe · log its ingredients',
        pick: { kind: 'DISH' as const, dish },
      })),
      ...(options.data?.ingredients ?? []).map((ingredient) => ({
        key: `i-${ingredient.id}`,
        kind: 'INGREDIENT' as const,
        name: ingredient.name,
        detail: `Ingredient${
          ingredient.unitCost
            ? ` · ${rupees(Number(ingredient.unitCost) * PER_UNIT[ingredient.baseUnit].factor)} / ${PER_UNIT[ingredient.baseUnit].label}`
            : ''
        }${ingredient.unitVolumeMl ? ` · ${trim(ingredient.unitVolumeMl)} ml a unit` : ''}`,
        recent: ingredient.recentCount,
        pick: { kind: 'INGREDIENT' as const, ingredient },
      })),
    ],
    [options.data],
  );

  const pick = (next: Picked) => {
    setPicked(next);
    setQuantity(next.kind === 'DISH' ? '1' : '');
    if (next.kind === 'DISH') setVariantId(next.dish.variants.at(-1)?.id);
    else setUnit(unitsFor(next.ingredient)[0]!.value);
    setStep('details');
  };

  const reset = () => {
    setPhoto(null);
    setPicked(null);
    setReasonId(null);
    setQuantity('1');
    setSearch('');
    setResult(null);
    setPhotoError(null);
    logWaste.reset();
    setStep('camera');
  };

  const submit = async () => {
    if (!photo || !item || !reasonId) return;
    try {
      const entry = await logWaste.mutateAsync({
        entry: { item, reasonId, ...(fromVoid && { kotItemVoidId: fromVoid.id }) },
        photo: photo.blob,
      });
      setResult(entry);
      setStep('result');
    } catch {
      // The error is shown above the button.
    }
  };

  const bump = (delta: number) => {
    const current = Number(quantity) || 0;
    const next = Math.max(0, Math.round((current + delta) * 1000) / 1000);
    setQuantity(next > 0 ? String(next) : '');
  };
  const increment =
    picked?.kind === 'DISH' ? 1 : unit === 'KG' || unit === 'L' ? 0.5 : unit === 'UNIT' ? 1 : 100;

  return {
    fromVoid,
    options,
    catalog,
    step,
    setStep,
    photo,
    setPhoto,
    photoError,
    preparing,
    onPhoto,
    picked,
    pick,
    search,
    setSearch,
    quantity,
    setQuantity,
    bump,
    increment,
    unit,
    setUnit,
    variantId,
    setVariantId,
    reasonId,
    setReasonId,
    request,
    estimate: estimate.data,
    estimateError: estimate.error
      ? getApiErrorMessage(estimate.error, 'Could not work out the cost.')
      : null,
    estimating: estimate.isFetching,
    logWaste,
    submitError: logWaste.error
      ? getApiErrorMessage(logWaste.error, 'Could not log the waste.')
      : null,
    submit,
    result,
    reset,
  };
}

export type WasteLogForm = ReturnType<typeof useWasteLogForm>;
