import { type CustomDecorator, SetMetadata } from '@nestjs/common';
import type { Feature } from '@rms/entitlements';

export const REQUIRED_FEATURE_KEY = 'requiredFeature';

/**
 * The restaurant's package must include at least one of these modules, checked by `FeatureGuard`.
 * A method-level decorator overrides a class-level one.
 */
export const RequireFeature = (...features: Feature[]): CustomDecorator<string> =>
  SetMetadata(REQUIRED_FEATURE_KEY, features);
