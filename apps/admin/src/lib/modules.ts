import {
  ALL_FEATURES,
  CORE_MODULES,
  type Feature,
  FEATURE_META,
  type FeatureGroup,
} from '@rms/entitlements';

/** Add-on modules by area, in catalog order. */
export const MODULE_GROUPS: { group: FeatureGroup; features: Feature[] }[] = [
  ...new Set(ALL_FEATURES.map((key) => FEATURE_META[key].group)),
].map((group) => ({
  group,
  features: ALL_FEATURES.filter((key) => FEATURE_META[key].group === group),
}));

/** Core modules are in every package and count towards "7 of 22". */
export const MODULE_TOTAL = CORE_MODULES.length + ALL_FEATURES.length;

export function moduleCount(addOns: number): number {
  return CORE_MODULES.length + addOns;
}
