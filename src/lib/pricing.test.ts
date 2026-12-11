import { describe, it, expect } from "vitest";
import { calculatePrice, type PricingTemplate, DEFAULT_APPLIQUE_PRICING } from "./pricing";

function makeTemplate(overrides: Partial<PricingTemplate> = {}): PricingTemplate {
  return {
    id: 1,
    name: "Test Template",
    is_default: 1,
    base_price: 5.0,
    hat_base_price: 5.5,
    stitch_threshold: 7000,
    overage_rate_per_1k: 0.45,
    price_per_1k_stitches: 0.45,
    color_change_fee: 0,
    min_price: 0,
    puff_surcharge: 2.0,
    specialty_garment_surcharge: 0.5,
    tag_line_fee: 2.75,
    individual_name_fee: 10.0,
    rebagging_fee: 0.5,
    special_thread_fee: 3.0,
    quantity_breaks: [],
    placement_fees: {},
    applique_pricing: DEFAULT_APPLIQUE_PRICING,
    notes: null,
    ...overrides,
  };
}

describe("calculatePrice", () => {
  it("returns base price when stitches are under threshold", () => {
    const template = makeTemplate();
    const result = calculatePrice(template, 5000, 1, 1);
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("charges overage for stitches above threshold", () => {
    const template = makeTemplate();
    // 10000 stitches = 3000 over threshold = 3 × $0.45 = $1.35 overage
    const result = calculatePrice(template, 10000, 1, 1);
    expect(result.pricePerUnit).toBe(6.35); // 5.00 + 1.35
    expect(result.breakdown).toContain("3.0K overage × $0.45/1K = $1.35");
  });

  it("uses hat base price when isHat is true", () => {
    const template = makeTemplate();
    const result = calculatePrice(template, 5000, 1, 1, undefined, true);
    expect(result.pricePerUnit).toBe(5.5);
  });

  it("charges color change fees for multiple colors", () => {
    const template = makeTemplate({ color_change_fee: 0.5 });
    // 3 colors = 2 changes × $0.50 = $1.00
    const result = calculatePrice(template, 5000, 3, 1);
    expect(result.pricePerUnit).toBe(6.0); // 5.00 + 1.00
  });

  it("does not charge color fee for single color", () => {
    const template = makeTemplate({ color_change_fee: 0.5 });
    const result = calculatePrice(template, 5000, 1, 1);
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("applies placement fee", () => {
    const template = makeTemplate({
      placement_fees: { "left chest": 1.0, "full back": 3.0 },
    });
    const result = calculatePrice(template, 5000, 1, 1, "full back");
    expect(result.pricePerUnit).toBe(8.0); // 5.00 + 3.00
  });

  it("ignores placement fee for unknown placement", () => {
    const template = makeTemplate({
      placement_fees: { "left chest": 1.0 },
    });
    const result = calculatePrice(template, 5000, 1, 1, "right sleeve");
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("enforces minimum price", () => {
    const template = makeTemplate({ base_price: 2.0, min_price: 5.0 });
    const result = calculatePrice(template, 1000, 1, 1);
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("does not apply minimum when price is above it", () => {
    const template = makeTemplate({ base_price: 8.0, min_price: 5.0 });
    const result = calculatePrice(template, 5000, 1, 1);
    expect(result.pricePerUnit).toBe(8.0);
  });

  it("applies quantity discount", () => {
    const template = makeTemplate({
      quantity_breaks: [
        { min_qty: 12, discount_percent: 5 },
        { min_qty: 24, discount_percent: 10 },
        { min_qty: 48, discount_percent: 15 },
      ],
    });
    // 30 units → 10% discount on $5.00 = $0.50 off
    const result = calculatePrice(template, 5000, 1, 30);
    expect(result.pricePerUnit).toBe(4.5);
  });

  it("applies highest applicable quantity break", () => {
    const template = makeTemplate({
      quantity_breaks: [
        { min_qty: 12, discount_percent: 5 },
        { min_qty: 24, discount_percent: 10 },
        { min_qty: 48, discount_percent: 15 },
      ],
    });
    // 50 units → 15% discount on $5.00 = $0.75 off
    const result = calculatePrice(template, 5000, 1, 50);
    expect(result.pricePerUnit).toBe(4.25);
  });

  it("does not apply quantity discount below minimum", () => {
    const template = makeTemplate({
      quantity_breaks: [{ min_qty: 12, discount_percent: 10 }],
    });
    const result = calculatePrice(template, 5000, 1, 5);
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("combines stitch overage, color fee, placement, and quantity discount", () => {
    const template = makeTemplate({
      color_change_fee: 0.25,
      placement_fees: { "left chest": 0.5 },
      quantity_breaks: [{ min_qty: 10, discount_percent: 10 }],
    });
    // Base: $5.00
    // Overage: 10000 - 7000 = 3000 stitches = 3 × $0.45 = $1.35
    // Colors: 4 colors - 1 = 3 changes × $0.25 = $0.75
    // Placement: $0.50
    // Subtotal: 5.00 + 1.35 + 0.75 + 0.50 = $7.60
    // Discount: 10% of $7.60 = $0.76
    // Final: $7.60 - $0.76 = $6.84
    const result = calculatePrice(template, 10000, 4, 12, "left chest");
    expect(result.pricePerUnit).toBe(6.84);
  });

  it("handles zero stitch count gracefully", () => {
    const template = makeTemplate();
    const result = calculatePrice(template, 0, 1, 1);
    expect(result.pricePerUnit).toBe(5.0);
  });

  it("includes breakdown strings", () => {
    const template = makeTemplate();
    const result = calculatePrice(template, 10000, 2, 1);
    expect(result.breakdown.length).toBeGreaterThan(0);
    expect(result.breakdown[0]).toContain("Base price");
  });
});

describe("calculatePrice edge cases", () => {
  it("rounds to 2 decimal places", () => {
    const template = makeTemplate({
      base_price: 3.33,
      stitch_threshold: 1000,
      overage_rate_per_1k: 0.33,
    });
    // 2000 stitches = 1000 over = 1 × 0.33 = $0.33
    // Total = 3.33 + 0.33 = 3.66
    const result = calculatePrice(template, 2000, 1, 1);
    expect(result.pricePerUnit).toBe(3.66);
  });

  it("handles zero overage rate", () => {
    const template = makeTemplate({ overage_rate_per_1k: 0, price_per_1k_stitches: 0 });
    const result = calculatePrice(template, 100000, 1, 1);
    expect(result.pricePerUnit).toBe(5.0);
  });
});
