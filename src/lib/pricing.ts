import { query, execute } from "./database";

export interface QuantityBreak {
  min_qty: number;
  discount_percent: number;
}

export interface NumberPricing {
  label: string;
  min_height: number;
  max_height: number;
  price_1color: number;
  price_2color: number;
}

export interface AppliquePricing {
  names_2inch_1color_base: number;
  names_2inch_1color_per_letter: number;
  names_2inch_2color_per_name: number;
  nameplate_price: number;
  digitizing_surcharge: number;
  number_pricing: NumberPricing[];
}

export const DEFAULT_APPLIQUE_PRICING: AppliquePricing = {
  names_2inch_1color_base: 10.00,
  names_2inch_1color_per_letter: 0.50,
  names_2inch_2color_per_name: 20.00,
  nameplate_price: 15.50,
  digitizing_surcharge: 10.00,
  number_pricing: [
    { label: '3-4"', min_height: 3, max_height: 4, price_1color: 0, price_2color: 0 },
    { label: '5-6"', min_height: 5, max_height: 6, price_1color: 0, price_2color: 0 },
    { label: '7-8"', min_height: 7, max_height: 8, price_1color: 0, price_2color: 0 },
    { label: '9-10"', min_height: 9, max_height: 10, price_1color: 0, price_2color: 0 },
  ],
};

export interface PricingTemplate {
  id: number;
  name: string;
  is_default: number;
  /** Regular garment base price — covers first stitch_threshold stitches */
  base_price: number;
  /** Hat/beanie base price — covers first stitch_threshold stitches */
  hat_base_price: number;
  /** Stitches included in the base price (default 7000) */
  stitch_threshold: number;
  /** Cost per 1,000 stitches above stitch_threshold */
  overage_rate_per_1k: number;
  /** Legacy field kept for backward compatibility */
  price_per_1k_stitches: number;
  color_change_fee: number;
  min_price: number;
  /** Per-garment surcharge for puff / 3D embroidery */
  puff_surcharge: number;
  /** Per-garment surcharge for bucket hats, foam hats, performance materials */
  specialty_garment_surcharge: number;
  /** Per-location fee for a tag line (back/side of hats) */
  tag_line_fee: number;
  /** Per-name fee for individual name embroidery */
  individual_name_fee: number;
  /** Per-garment re-bagging fee */
  rebagging_fee: number;
  /** Flat fee per special thread color ordered */
  special_thread_fee: number;
  quantity_breaks: QuantityBreak[];
  placement_fees: Record<string, number>;
  applique_pricing: AppliquePricing;
  notes: string | null;
}

interface PricingTemplateRow {
  id: number;
  name: string;
  is_default: number;
  base_price: number;
  hat_base_price: number;
  stitch_threshold: number;
  overage_rate_per_1k: number;
  price_per_1k_stitches: number;
  color_change_fee: number;
  min_price: number;
  puff_surcharge: number;
  specialty_garment_surcharge: number;
  tag_line_fee: number;
  individual_name_fee: number;
  rebagging_fee: number;
  special_thread_fee: number;
  quantity_breaks: string;
  placement_fees: string;
  applique_pricing: string;
  notes: string | null;
}

function parseTemplate(row: PricingTemplateRow): PricingTemplate {
  let breaks: QuantityBreak[] = [];
  let fees: Record<string, number> = {};
  let applique: AppliquePricing = { ...DEFAULT_APPLIQUE_PRICING };
  try { breaks = JSON.parse(row.quantity_breaks); } catch { /* empty */ }
  try { fees = JSON.parse(row.placement_fees); } catch { /* empty */ }
  try {
    const parsed = JSON.parse(row.applique_pricing);
    if (parsed && typeof parsed === "object") applique = { ...DEFAULT_APPLIQUE_PRICING, ...parsed };
  } catch { /* empty */ }
  return {
    ...row,
    hat_base_price: row.hat_base_price ?? 5.50,
    stitch_threshold: row.stitch_threshold ?? 7000,
    overage_rate_per_1k: row.overage_rate_per_1k ?? 0.45,
    puff_surcharge: row.puff_surcharge ?? 2.00,
    specialty_garment_surcharge: row.specialty_garment_surcharge ?? 0.50,
    tag_line_fee: row.tag_line_fee ?? 2.75,
    individual_name_fee: row.individual_name_fee ?? 10.00,
    rebagging_fee: row.rebagging_fee ?? 0.50,
    special_thread_fee: row.special_thread_fee ?? 3.00,
    quantity_breaks: breaks,
    placement_fees: fees,
    applique_pricing: applique,
  };
}

export async function getPricingTemplates(): Promise<PricingTemplate[]> {
  const rows = await query<PricingTemplateRow>(
    "SELECT * FROM pricing_templates ORDER BY is_default DESC, name ASC"
  );
  return rows.map(parseTemplate);
}

export async function getDefaultTemplate(): Promise<PricingTemplate | null> {
  const rows = await query<PricingTemplateRow>(
    "SELECT * FROM pricing_templates WHERE is_default = 1 LIMIT 1"
  );
  return rows.length > 0 ? parseTemplate(rows[0]) : null;
}

export async function savePricingTemplate(t: Omit<PricingTemplate, "id"> & { id?: number }): Promise<number> {
  const breaksJson = JSON.stringify(t.quantity_breaks);
  const feesJson = JSON.stringify(t.placement_fees);
  const appliqueJson = JSON.stringify(t.applique_pricing);

  if (t.is_default) {
    // Clear other defaults. If the subsequent INSERT/UPDATE fails, the old default
    // is already cleared — but this is preferable to having TWO defaults.
    // The WHERE clause avoids clearing the row we're about to update. (fixes D1.4)
    await execute(
      "UPDATE pricing_templates SET is_default = 0 WHERE is_default = 1" + (t.id ? " AND id != $1" : ""),
      t.id ? [t.id] : []
    );
  }

  // Keep price_per_1k_stitches in sync with overage_rate_per_1k for legacy compat
  const overageRate = t.overage_rate_per_1k;

  if (t.id) {
    await execute(
      `UPDATE pricing_templates SET
         name=$1, is_default=$2, base_price=$3, hat_base_price=$4,
         stitch_threshold=$5, overage_rate_per_1k=$6, price_per_1k_stitches=$7,
         color_change_fee=$8, min_price=$9,
         puff_surcharge=$10, specialty_garment_surcharge=$11,
         tag_line_fee=$12, individual_name_fee=$13,
         rebagging_fee=$14, special_thread_fee=$15,
         quantity_breaks=$16, placement_fees=$17, notes=$18,
         applique_pricing=$19, updated_at=datetime('now')
       WHERE id=$20`,
      [
        t.name, t.is_default, t.base_price, t.hat_base_price,
        t.stitch_threshold, overageRate, overageRate,
        t.color_change_fee, t.min_price,
        t.puff_surcharge, t.specialty_garment_surcharge,
        t.tag_line_fee, t.individual_name_fee,
        t.rebagging_fee, t.special_thread_fee,
        breaksJson, feesJson, t.notes || null, appliqueJson, t.id,
      ]
    );
    return t.id;
  } else {
    const result = await execute(
      `INSERT INTO pricing_templates (
         name, is_default, base_price, hat_base_price,
         stitch_threshold, overage_rate_per_1k, price_per_1k_stitches,
         color_change_fee, min_price,
         puff_surcharge, specialty_garment_surcharge,
         tag_line_fee, individual_name_fee,
         rebagging_fee, special_thread_fee,
         quantity_breaks, placement_fees, notes, applique_pricing
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        t.name, t.is_default, t.base_price, t.hat_base_price,
        t.stitch_threshold, overageRate, overageRate,
        t.color_change_fee, t.min_price,
        t.puff_surcharge, t.specialty_garment_surcharge,
        t.tag_line_fee, t.individual_name_fee,
        t.rebagging_fee, t.special_thread_fee,
        breaksJson, feesJson, t.notes || null, appliqueJson,
      ]
    );
    return result.lastInsertId;
  }
}

export async function deletePricingTemplate(id: number): Promise<void> {
  await execute("DELETE FROM pricing_templates WHERE id = $1", [id]);
}

/**
 * Calculate the per-unit embroidery price given design properties and a pricing template.
 *
 * Pricing model:
 *   base price covers the first `stitch_threshold` stitches.
 *   stitches above the threshold are charged at `overage_rate_per_1k` per 1,000.
 *
 * @param isHat - use hat_base_price instead of base_price
 */
export function calculatePrice(
  template: PricingTemplate,
  stitchCount: number,
  numColors: number,
  quantity: number,
  placement?: string,
  isHat?: boolean
): { pricePerUnit: number; breakdown: string[] } {
  const breakdown: string[] = [];
  const threshold = template.stitch_threshold || 7000;
  const overageRate = template.overage_rate_per_1k || template.price_per_1k_stitches;

  // Base price
  const base = isHat ? template.hat_base_price : template.base_price;
  let price = base;
  breakdown.push(`Base price (first ${(threshold / 1000).toFixed(0)}K stitches): $${base.toFixed(2)}`);

  // Stitch overage
  if (stitchCount > threshold && overageRate > 0) {
    const overageStitches = stitchCount - threshold;
    const stitchFee = (overageStitches / 1000) * overageRate;
    price += stitchFee;
    breakdown.push(`${(overageStitches / 1000).toFixed(1)}K overage × $${overageRate.toFixed(2)}/1K = $${stitchFee.toFixed(2)}`);
  }

  // Color change fee
  if (numColors > 1 && template.color_change_fee > 0) {
    const colorFee = (numColors - 1) * template.color_change_fee;
    price += colorFee;
    breakdown.push(`${numColors - 1} color changes × $${template.color_change_fee.toFixed(2)} = $${colorFee.toFixed(2)}`);
  }

  // Placement fee
  if (placement && template.placement_fees[placement]) {
    const placementFee = template.placement_fees[placement];
    price += placementFee;
    breakdown.push(`${placement} surcharge: $${placementFee.toFixed(2)}`);
  }

  // Quantity discount (applied BEFORE min_price floor)
  if (quantity > 1 && template.quantity_breaks.length > 0) {
    const sortedBreaks = [...template.quantity_breaks].sort((a, b) => b.min_qty - a.min_qty);
    const applicableBreak = sortedBreaks.find((b) => quantity >= b.min_qty);
    if (applicableBreak && applicableBreak.discount_percent > 0) {
      const discount = price * (applicableBreak.discount_percent / 100);
      price -= discount;
      breakdown.push(`Qty ${quantity}+ discount (${applicableBreak.discount_percent}%): -$${discount.toFixed(2)}`);
    }
  }

  // Apply minimum price AFTER all discounts — ensures min_price is a true floor
  if (price < template.min_price && template.min_price > 0) {
    price = template.min_price;
    breakdown.push(`Minimum price applied: $${template.min_price.toFixed(2)}`);
  }

  return {
    pricePerUnit: Math.round(price * 100) / 100,
    breakdown,
  };
}
