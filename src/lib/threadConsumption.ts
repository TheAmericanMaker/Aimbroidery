/**
 * Thread consumption estimation formulas based on industry standards.
 *
 * Industry data:
 * - ~5m of top thread per 1,000 embroidery stitches (Madeira/Coats average)
 * - ~2.3m of bobbin thread per 1,000 stitches
 * - 10-15% waste factor is standard (breakage, trim, chaining)
 * - Standard spool sizes: 1,000m, 5,000m (mini-king)
 * - Heavier fabrics use ~10-20% more thread
 */

export interface ConsumptionEstimate {
  topThreadMeters: number;
  bobbinThreadMeters: number;
  totalMeters: number;
}

export interface PerColorEstimate {
  spoolId: number | null;
  threadBrand: string | null;
  colorCode: string | null;
  colorName: string;
  hexColor: string | null;
  needlePosition: number;
  metersNeeded: number;
  spoolsNeeded: number;
  currentStock: number | null;
  spoolSizeMeters: number;
  sufficient: boolean;
}

export interface OrderConsumptionEstimate {
  orderId: number;
  orderNumber: string;
  totalTopThreadMeters: number;
  totalBobbinMeters: number;
  colorBreakdown: PerColorEstimate[];
  bobbinSpoolsNeeded: number;
  estimatedThreadCost: number;
  warnings: string[];
}

/**
 * Estimate total thread consumption for a given stitch count + quantity.
 */
export function estimateConsumption(
  stitchCount: number,
  quantity: number,
  ratePerK: number = 5.0,
  bobbinRatePerK: number = 2.3,
  wasteFactor: number = 0.12,
): ConsumptionEstimate {
  const totalStitches = stitchCount * quantity;
  const rawTop = (totalStitches / 1000) * ratePerK;
  const rawBobbin = (totalStitches / 1000) * bobbinRatePerK;
  const topThreadMeters = rawTop * (1 + wasteFactor);
  const bobbinThreadMeters = rawBobbin * (1 + wasteFactor);

  return {
    topThreadMeters: Math.ceil(topThreadMeters * 10) / 10,
    bobbinThreadMeters: Math.ceil(bobbinThreadMeters * 10) / 10,
    totalMeters: Math.ceil((topThreadMeters + bobbinThreadMeters) * 10) / 10,
  };
}

/**
 * Calculate how many spools are needed for a given meter consumption.
 * Returns fractional value (e.g., 1.3 means you need 2 spools).
 */
export function spoolsNeeded(metersNeeded: number, spoolSizeMeters: number): number {
  if (spoolSizeMeters <= 0) return 0;
  return Math.ceil((metersNeeded / spoolSizeMeters) * 100) / 100;
}

/**
 * Estimate meters per color assuming even distribution across all needle positions.
 * In practice, some colors are used more than others, but without per-color stitch
 * data from the design file, equal distribution is the standard estimate.
 */
export function metersPerColor(
  totalTopMeters: number,
  colorCount: number,
): number {
  if (colorCount <= 0) return totalTopMeters;
  return Math.ceil((totalTopMeters / colorCount) * 10) / 10;
}

/**
 * Parse a spool size string (e.g., "1000m", "5000m", "1100 yards") into meters.
 * Falls back to defaultMeters if unparseable.
 */
export function parseSpoolSizeMeters(spoolSize: string | null, defaultMeters: number = 1000): number {
  if (!spoolSize) return defaultMeters;
  const clean = spoolSize.toLowerCase().trim();

  // Try direct meter match: "1000m", "1000 m", "1000 meters"
  const meterMatch = clean.match(/^([\d,.]+)\s*m(?:eters?)?$/);
  if (meterMatch) return parseFloat(meterMatch[1].replace(",", ""));

  // Try yard match: "1100 yards", "1100yd"
  const yardMatch = clean.match(/^([\d,.]+)\s*(?:yards?|yd)$/);
  if (yardMatch) return Math.round(parseFloat(yardMatch[1].replace(",", "")) * 0.9144);

  // Try bare number (assume meters)
  const num = parseFloat(clean);
  if (!isNaN(num) && num > 0) return num;

  return defaultMeters;
}
