/**
 * Auto-deducts thread inventory when an order is marked as completed.
 * Calculates consumption based on stitch count × quantity × industry rates.
 */
import { query } from "./database";
import { settingsRepo, inventoryTxRepo } from "./repositories";
import { estimateConsumption, metersPerColor, parseSpoolSizeMeters, spoolsNeeded } from "./threadConsumption";

export interface DeductionResult {
  deducted: Array<{
    spoolId: number;
    colorName: string;
    threadBrand: string;
    quantityDeducted: number;
    metersConsumed: number;
    newStock: number;
  }>;
  warnings: string[];
  totalMeters: number;
  estimatedCost: number;
}

interface LineItemForConsumption {
  design_id: number | null;
  thread_profile_id: number | null;
  quantity: number;
  stitch_count: number | null;
}

interface ThreadColorForConsumption {
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  spool_id: number | null;
  spool_size: string | null;
  cost_per_spool: number | null;
  quantity_on_hand: number | null;
  minimum_stock: number | null;
}

/**
 * Deduct thread inventory for a completed order.
 * Returns a summary of what was deducted and any warnings.
 */
export async function deductForOrder(
  orderId: number,
  userId?: number | null,
): Promise<DeductionResult> {
  const result: DeductionResult = { deducted: [], warnings: [], totalMeters: 0, estimatedCost: 0 };

  // Load consumption settings
  const settings = await settingsRepo.getMultiple([
    "thread_consumption_rate_per_1k",
    "bobbin_consumption_rate_per_1k",
    "thread_waste_factor",
    "default_spool_size_meters",
  ]);
  const ratePerK = parseFloat(settings.thread_consumption_rate_per_1k || "5.0");
  const bobbinRatePerK = parseFloat(settings.bobbin_consumption_rate_per_1k || "2.3");
  const wasteFactor = parseFloat(settings.thread_waste_factor || "0.12");
  const defaultSpoolMeters = parseFloat(settings.default_spool_size_meters || "1000");

  // Get order line items with their design stitch counts
  const lineItems = await query<LineItemForConsumption>(
    `SELECT oli.design_id, oli.thread_profile_id, oli.quantity,
       d.stitch_count
     FROM order_line_items oli
     LEFT JOIN designs d ON d.id = oli.design_id
     WHERE oli.order_id = $1`,
    [orderId]
  );

  // Track already-deducted spools to aggregate across line items
  const spoolDeductions = new Map<number, { meters: number; quantity: number; colorName: string; threadBrand: string; cost: number }>();

  for (const item of lineItems) {
    if (!item.stitch_count || !item.thread_profile_id) continue;

    // Get thread colors for this profile, matched to inventory
    const colors = await query<ThreadColorForConsumption>(
      `SELECT tc.needle_position, tc.color_name, tc.color_code, tc.thread_brand,
         ts.id as spool_id, ts.spool_size, ts.cost_per_spool,
         ts.quantity_on_hand, ts.minimum_stock
       FROM thread_colors tc
       LEFT JOIN thread_spools ts ON ts.color_code = tc.color_code
         AND ts.thread_brand = tc.thread_brand AND ts.deleted_at IS NULL
       WHERE tc.thread_profile_id = $1
       ORDER BY tc.needle_position`,
      [item.thread_profile_id]
    );

    if (colors.length === 0) continue;

    // Calculate consumption
    const consumption = estimateConsumption(
      item.stitch_count,
      item.quantity,
      ratePerK,
      bobbinRatePerK,
      wasteFactor,
    );

    const metersEachColor = metersPerColor(consumption.topThreadMeters, colors.length);

    for (const color of colors) {
      if (!color.spool_id) {
        result.warnings.push(`No spool in inventory for ${color.color_name} (${color.thread_brand} ${color.color_code})`);
        continue;
      }

      const spoolMeters = parseSpoolSizeMeters(color.spool_size, defaultSpoolMeters);
      const spoolsUsed = spoolsNeeded(metersEachColor, spoolMeters);
      // Round to nearest integer for inventory deduction (you use whole spools but partial = 1)
      const quantityToDeduct = Math.max(1, Math.ceil(spoolsUsed));

      const existing = spoolDeductions.get(color.spool_id);
      if (existing) {
        existing.meters += metersEachColor;
        existing.quantity += quantityToDeduct;
      } else {
        spoolDeductions.set(color.spool_id, {
          meters: metersEachColor,
          quantity: quantityToDeduct,
          colorName: color.color_name,
          threadBrand: color.thread_brand || "",
          cost: (color.cost_per_spool ?? 0) * quantityToDeduct,
        });
      }
    }
  }

  // Execute deductions
  for (const [spoolId, deduction] of spoolDeductions) {
    await inventoryTxRepo.logThreadTransaction({
      thread_spool_id: spoolId,
      transaction_type: "production_use",
      quantity_change: -deduction.quantity,
      reference_type: "order",
      reference_id: orderId,
      meters_consumed: deduction.meters,
      notes: `Auto-deducted for order completion`,
      created_by: userId,
    });

    // Get updated stock
    const [spool] = await query<{ quantity_on_hand: number; minimum_stock: number }>(
      "SELECT quantity_on_hand, minimum_stock FROM thread_spools WHERE id = $1",
      [spoolId]
    );

    result.deducted.push({
      spoolId,
      colorName: deduction.colorName,
      threadBrand: deduction.threadBrand,
      quantityDeducted: deduction.quantity,
      metersConsumed: deduction.meters,
      newStock: spool?.quantity_on_hand ?? 0,
    });

    result.totalMeters += deduction.meters;
    result.estimatedCost += deduction.cost;

    // Check for low stock warnings
    if (spool && spool.quantity_on_hand <= 0) {
      result.warnings.push(`${deduction.colorName} (${deduction.threadBrand}) is now OUT OF STOCK`);
    } else if (spool && spool.quantity_on_hand <= spool.minimum_stock) {
      result.warnings.push(`${deduction.colorName} (${deduction.threadBrand}) is now LOW STOCK (${spool.quantity_on_hand} remaining)`);
    }
  }

  return result;
}

/**
 * Estimate thread consumption for an order WITHOUT deducting.
 * Used for pre-production planning and the design calculator.
 */
export async function estimateForOrder(orderId: number): Promise<DeductionResult> {
  // Same logic as deductForOrder but without actually deducting
  const result: DeductionResult = { deducted: [], warnings: [], totalMeters: 0, estimatedCost: 0 };

  const settings = await settingsRepo.getMultiple([
    "thread_consumption_rate_per_1k",
    "thread_waste_factor",
    "default_spool_size_meters",
  ]);
  const ratePerK = parseFloat(settings.thread_consumption_rate_per_1k || "5.0");
  const wasteFactor = parseFloat(settings.thread_waste_factor || "0.12");
  const defaultSpoolMeters = parseFloat(settings.default_spool_size_meters || "1000");

  const lineItems = await query<LineItemForConsumption>(
    `SELECT oli.design_id, oli.thread_profile_id, oli.quantity, d.stitch_count
     FROM order_line_items oli
     LEFT JOIN designs d ON d.id = oli.design_id
     WHERE oli.order_id = $1`,
    [orderId]
  );

  for (const item of lineItems) {
    if (!item.stitch_count || !item.thread_profile_id) continue;

    const colors = await query<ThreadColorForConsumption>(
      `SELECT tc.needle_position, tc.color_name, tc.color_code, tc.thread_brand,
         ts.id as spool_id, ts.spool_size, ts.cost_per_spool,
         ts.quantity_on_hand, ts.minimum_stock
       FROM thread_colors tc
       LEFT JOIN thread_spools ts ON ts.color_code = tc.color_code
         AND ts.thread_brand = tc.thread_brand AND ts.deleted_at IS NULL
       WHERE tc.thread_profile_id = $1`,
      [item.thread_profile_id]
    );

    if (colors.length === 0) continue;

    const consumption = estimateConsumption(item.stitch_count, item.quantity, ratePerK, 2.3, wasteFactor);
    const metersEachColor = metersPerColor(consumption.topThreadMeters, colors.length);

    for (const color of colors) {
      const spoolMeters = parseSpoolSizeMeters(color.spool_size, defaultSpoolMeters);
      const spoolsUsedFraction = spoolsNeeded(metersEachColor, spoolMeters);
      const quantityNeeded = Math.max(1, Math.ceil(spoolsUsedFraction));

      result.deducted.push({
        spoolId: color.spool_id ?? 0,
        colorName: color.color_name,
        threadBrand: color.thread_brand || "",
        quantityDeducted: quantityNeeded,
        metersConsumed: metersEachColor,
        newStock: (color.quantity_on_hand ?? 0) - quantityNeeded,
      });

      result.totalMeters += metersEachColor;
      result.estimatedCost += (color.cost_per_spool ?? 0) * quantityNeeded;

      if (!color.spool_id) {
        result.warnings.push(`No spool for ${color.color_name} (${color.thread_brand} ${color.color_code})`);
      } else if ((color.quantity_on_hand ?? 0) < quantityNeeded) {
        result.warnings.push(`Insufficient ${color.color_name}: need ${quantityNeeded}, have ${color.quantity_on_hand ?? 0}`);
      }
    }
  }

  return result;
}
