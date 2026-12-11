/**
 * End-to-end workflow tests for core business logic.
 *
 * These tests verify the business logic chains that underpin the app's
 * key workflows, without requiring a database connection (pure functions).
 */

import { describe, it, expect } from "vitest";
import { calculatePrice, type PricingTemplate } from "./pricing";
import { canAccess, getAllowedActions } from "./permissions";
import { hashPassword, verifyPassword } from "./auth";
import { translateSqlToPostgres } from "./databaseAdapter";

// ── Workflow 1: Order Pricing ───────────────────────────────────────────────

describe("Order pricing workflow", () => {
  const template: PricingTemplate = {
    id: 1,
    name: "Standard",
    is_default: 1,
    base_price: 5.00,
    price_per_1k_stitches: 0,
    color_change_fee: 0.50,
    min_price: 5.00,
    quantity_breaks: [
      { min_qty: 12, discount_percent: 10 },
      { min_qty: 24, discount_percent: 15 },
      { min_qty: 48, discount_percent: 20 },
    ],
    placement_fees: {},
    notes: null,
    applique_pricing: {
      names_2inch_1color_base: 10,
      names_2inch_1color_per_letter: 0.50,
      names_2inch_2color_per_name: 20,
      nameplate_price: 15.50,
      digitizing_surcharge: 10,
      number_pricing: [],
    },
    stitch_threshold: 7000,
    overage_rate_per_1k: 0.45,
    hat_base_price: 5.50,
    puff_surcharge: 2.00,
    specialty_garment_surcharge: 0.50,
    tag_line_fee: 2.75,
    individual_name_fee: 10.00,
    rebagging_fee: 0.50,
    special_thread_fee: 3.00,
  };

  it("calculates base price for simple design under stitch threshold", () => {
    const result = calculatePrice(template, 5000, 1, 1);
    expect(result.pricePerUnit).toBe(5.00);
  });

  it("adds overage for stitches above threshold", () => {
    const result = calculatePrice(template, 17000, 1, 1);
    // 5.00 base + (10000/1000 * 0.45) = 5.00 + 4.50 = 9.50
    expect(result.pricePerUnit).toBeCloseTo(9.50, 2);
  });

  it("adds color change fees", () => {
    const result = calculatePrice(template, 5000, 4, 1);
    // 5.00 base + 3 color changes * 0.50 = 6.50
    expect(result.pricePerUnit).toBeCloseTo(6.50, 2);
  });

  it("applies quantity break discount for 48 units (min_price floor)", () => {
    const result = calculatePrice(template, 5000, 1, 48);
    // 5.00 base → 20% discount → 4.00, but min_price ($5.00) is a true floor
    // applied AFTER discounts, so final price is $5.00
    expect(result.pricePerUnit).toBeCloseTo(5.00, 2);
    expect(result.breakdown.some((b) => b.includes("Minimum price applied"))).toBe(true);
  });

  it("applies quantity break discount when result stays above min_price", () => {
    // Use a higher stitch count so the pre-discount price exceeds min_price after discount
    // 5.00 base + (10000/1000 * 0.45) = 9.50 → 20% discount → 7.60
    const result = calculatePrice(template, 17000, 1, 48);
    expect(result.pricePerUnit).toBeCloseTo(7.60, 2);
    expect(result.breakdown.some((b) => b.includes("discount"))).toBe(true);
    expect(result.breakdown.some((b) => b.includes("Minimum price"))).toBe(false);
  });

  it("uses hat base price", () => {
    const result = calculatePrice(template, 5000, 1, 1, undefined, true);
    expect(result.pricePerUnit).toBe(5.50);
  });

  it("provides readable breakdown", () => {
    const result = calculatePrice(template, 17000, 3, 24);
    expect(result.breakdown.length).toBeGreaterThan(0);
    expect(result.breakdown.some((b) => b.includes("Base price"))).toBe(true);
    expect(result.breakdown.some((b) => b.includes("overage"))).toBe(true);
    expect(result.breakdown.some((b) => b.includes("color change"))).toBe(true);
    expect(result.breakdown.some((b) => b.includes("discount"))).toBe(true);
  });

  it("enforces minimum price", () => {
    const lowTemplate = { ...template, base_price: 1.00, min_price: 5.00 };
    const result = calculatePrice(lowTemplate, 1000, 1, 1);
    expect(result.pricePerUnit).toBe(5.00);
  });
});

// ── Workflow 2: Auth → RBAC → Permissions ───────────────────────────────────

describe("Auth and permissions workflow", () => {
  it("owner has full access", () => {
    expect(canAccess("owner", "manage_users")).toBe(true);
    expect(canAccess("owner", "delete_orders")).toBe(true);
    expect(canAccess("owner", "view_reports")).toBe(true);
  });

  it("manager has limited admin access", () => {
    expect(canAccess("manager", "manage_users")).toBe(false);
    expect(canAccess("manager", "delete_orders")).toBe(true);
    expect(canAccess("manager", "view_reports")).toBe(true);
  });

  it("operator has restricted access", () => {
    expect(canAccess("operator", "manage_users")).toBe(false);
    expect(canAccess("operator", "delete_orders")).toBe(false);
    expect(canAccess("operator", "view_reports")).toBe(false);
    expect(canAccess("operator", "create_orders")).toBe(true);
  });

  it("password hashing is consistent and secure", async () => {
    const password = "shop_password_123";
    const hash = await hashPassword(password);

    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("allowed actions list grows with role privilege", () => {
    const operatorActions = getAllowedActions("operator");
    const managerActions = getAllowedActions("manager");
    const ownerActions = getAllowedActions("owner");

    expect(ownerActions.length).toBeGreaterThan(managerActions.length);
    expect(managerActions.length).toBeGreaterThan(operatorActions.length);
  });
});

// ── Workflow 3: Database Backend Switching ───────────────────────────────────

describe("Database backend SQL translation", () => {
  it("translates a full repository UPDATE query", () => {
    const sql = "UPDATE orders SET status=$1, updated_at=datetime('now') WHERE id=$2";
    const pg = translateSqlToPostgres(sql);
    expect(pg).toBe("UPDATE orders SET status=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2");
  });

  it("translates date comparisons in WHERE clauses", () => {
    const sql = "SELECT COUNT(*) as count FROM orders WHERE due_date < date('now') AND status NOT IN ('completed')";
    const pg = translateSqlToPostgres(sql);
    expect(pg).toContain("CURRENT_DATE");
    expect(pg).not.toContain("date('now')");
  });

  it("handles CREATE TABLE with auto-increment", () => {
    const sql = "CREATE TABLE IF NOT EXISTS foo (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)";
    const pg = translateSqlToPostgres(sql);
    expect(pg).toContain("id SERIAL PRIMARY KEY");
    expect(pg).not.toContain("AUTOINCREMENT");
  });

  it("leaves standard SQL unchanged", () => {
    const sql = "SELECT * FROM customers WHERE id = $1";
    expect(translateSqlToPostgres(sql)).toBe(sql);
  });
});
