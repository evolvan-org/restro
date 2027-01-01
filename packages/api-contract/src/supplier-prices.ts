import { priceJumpPercent } from './costing';
import {
  inventorySupplyMeasures,
  isInventoryPackageUnit,
  type PriceDifference,
  type SupplyPrice,
} from './inventory';

/*
 * Set price against paid price, shared by the API and the web app so the warning shown while
 * receiving goods is the same difference the server records.
 */

type SupplyUnitTerms = Pick<SupplyPrice, 'unit' | 'packageSize'>;

/** A difference smaller than half a paisa is no difference. */
const MIN_DIFFERENCE = 0.005;
/** Scanned invoices store the cost per g, ml or unit with 6 decimals: at most this much is rounding. */
const SCAN_ROUNDING_PER_BASE = 0.0000005;

const plain = (value: number, decimals: number): string =>
  value.toFixed(decimals).replace(/\.?0+$/, '');

/** Base units (g, ml or pieces) in one supplier unit: a 25 kg bag → 25000. */
export function supplyFactor({ unit, packageSize }: SupplyUnitTerms): number {
  if (!isInventoryPackageUnit(unit)) return inventorySupplyMeasures[unit].factor;
  if (!packageSize) throw new Error(`A price per ${unit} needs its package contents`);
  return Number(packageSize.quantity) * inventorySupplyMeasures[packageSize.unit].factor;
}

/** The same price in another unit: ₹0.41 per g → ₹410 per kg. */
export function convertSupplyPrice(price: SupplyPrice, target: SupplyUnitTerms): SupplyPrice {
  const unitCost = (Number(price.unitCost) * supplyFactor(target)) / supplyFactor(price);
  return {
    unitCost: plain(unitCost, 8),
    unit: target.unit,
    packageSize: target.packageSize,
  };
}

/** Prices per g or ml read better per kg or litre; other units stay as they are. */
export function displaySupplyPrice(price: SupplyPrice): SupplyPrice {
  if (price.unit === 'G') return convertSupplyPrice(price, { unit: 'KG', packageSize: null });
  if (price.unit === 'ML') return convertSupplyPrice(price, { unit: 'L', packageSize: null });
  return price;
}

/** How far the paid price is from the set price, in the set price's display unit; null when equal. */
export function supplierPriceDifference(
  set: SupplyPrice,
  paid: SupplyPrice,
): PriceDifference | null {
  const base = displaySupplyPrice(set);
  const before = Number(base.unitCost);
  const after = Number(convertSupplyPrice(paid, base).unitCost);
  const change = after - before;
  const tolerance = Math.max(MIN_DIFFERENCE, SCAN_ROUNDING_PER_BASE * supplyFactor(base));
  if (Math.abs(change) < tolerance) return null;
  return {
    change: change.toFixed(2),
    changePercent: Math.round((priceJumpPercent(before, after) ?? 0) * 10) / 10,
  };
}
