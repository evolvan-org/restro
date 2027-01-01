import { z } from 'zod';

/*
 * REST-158: liquor sold by the peg and by the bottle. A peg is a portion whose factor scales the
 * base recipe (one base peg, e.g. 60 ml), and a bottle is a portion with factor bottle ÷ base peg.
 * Shared by the API and the web so the wizard and the stock screens agree on every number.
 */

/** Peg sizes offered by default, in ml, when a restaurant has not set its own. */
export const DEFAULT_PEG_PRESETS_ML: readonly number[] = [30, 60, 90];
export const PEG_PRESETS_MAX = 6;
export const PEG_ML_MIN = 1;
export const PEG_ML_MAX = 500;

function hasAtMostThreeDecimals(value: number): boolean {
  return Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6;
}

const pegMlMessage = `Each peg must be between ${PEG_ML_MIN} and ${PEG_ML_MAX} ml`;

export const pegMlSchema = z
  .number({ invalid_type_error: 'Peg size must be a number' })
  .min(PEG_ML_MIN, pegMlMessage)
  .max(PEG_ML_MAX, pegMlMessage)
  .refine(hasAtMostThreeDecimals, 'Peg size can have at most 3 decimal places');

/** The restaurant's peg sizes in ml: 1-6 distinct values. */
export const pegPresetsSchema = z
  .array(pegMlSchema)
  .min(1, 'Add at least one peg size')
  .max(PEG_PRESETS_MAX, `At most ${PEG_PRESETS_MAX} peg sizes`)
  .refine((values) => new Set(values).size === values.length, 'Two pegs have the same size')
  .describe(`Peg sizes in ml (default ${DEFAULT_PEG_PRESETS_ML.join('/')})`);

export type PegPresets = z.infer<typeof pegPresetsSchema>;

/** A number as a decimal string with at most 3 fraction digits and no trailing zeros. */
function toDecimalString(value: number): string {
  return String(Number(value.toFixed(3)));
}

/**
 * The portion factor for a portion of `portionMl` when the base recipe pours `basePegMl`:
 * 30 on a 60 ml base → "0.5", a 750 ml bottle → "12.5". Up to 3 decimals, as portions store.
 */
export function pegPortionFactor(portionMl: number, basePegMl: number): string {
  if (!(portionMl > 0) || !(basePegMl > 0)) {
    throw new RangeError('Peg and base peg sizes must be greater than 0');
  }
  return toDecimalString(portionMl / basePegMl);
}

/**
 * A liquid balance in bottles + ml: 2310 ml of a 750 ml bottle → "3 bottles + 60 ml", a negative
 * balance → "−(3 bottles + 60 ml)". Without a bottle size it is plain ml.
 */
export function bottleVolumeLabel(quantityMl: number, unitVolumeMl: number | null): string {
  const negative = quantityMl < 0;
  const absolute = Math.abs(quantityMl);
  let label: string;
  let compound = false;

  if (unitVolumeMl === null || !(unitVolumeMl > 0)) {
    label = `${toDecimalString(absolute)} ml`;
  } else {
    const bottles = Math.floor(Number((absolute / unitVolumeMl).toFixed(9)));
    const remainder = Number((absolute - bottles * unitVolumeMl).toFixed(3));
    const parts: string[] = [];
    if (bottles > 0) parts.push(`${bottles} ${bottles === 1 ? 'bottle' : 'bottles'}`);
    if (remainder > 0 || bottles === 0) parts.push(`${toDecimalString(remainder)} ml`);
    label = parts.join(' + ');
    compound = parts.length > 1;
  }

  if (!negative || Number(absolute.toFixed(3)) === 0) return label;
  return compound ? `−(${label})` : `−${label}`;
}
