import { describe, it, expect } from "vitest";
import { hashPassword, readTrustedWorkstationUserId, verifyPassword, validateOwnerCredentials } from "./auth";
import { canAccess, getAllowedActions, type Action } from "./permissions";

// ── Password Hashing ────────────────────────────────────────────────────────

describe("Password hashing", () => {
  it("hashes a password and verifies it", async () => {
    const hash = await hashPassword("test123");
    expect(hash).not.toBe("test123");
    expect(hash.startsWith("$2")).toBe(true); // bcrypt prefix
    expect(await verifyPassword("test123", hash)).toBe(true);
  });

  it("rejects wrong password", async () => {
    const hash = await hashPassword("correct");
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("produces different hashes for same input (salt)", async () => {
    const hash1 = await hashPassword("same");
    const hash2 = await hashPassword("same");
    expect(hash1).not.toBe(hash2);
    // Both should still verify
    expect(await verifyPassword("same", hash1)).toBe(true);
    expect(await verifyPassword("same", hash2)).toBe(true);
  });

  it("accepts valid first-run owner credentials", () => {
    expect(validateOwnerCredentials({
      username: "owner",
      displayName: "Shop Owner",
      password: "correct horse battery staple",
      confirmPassword: "correct horse battery staple",
    })).toEqual({ valid: true });
  });

  it("rejects incomplete or weak first-run owner credentials", () => {
    expect(validateOwnerCredentials({
      username: " ",
      displayName: "Shop Owner",
      password: "short",
      confirmPassword: "different",
    })).toEqual({ valid: false, error: "Username is required." });

    expect(validateOwnerCredentials({
      username: "owner",
      displayName: " ",
      password: "long-enough-password",
      confirmPassword: "long-enough-password",
    })).toEqual({ valid: false, error: "Display name is required." });

    expect(validateOwnerCredentials({
      username: "owner",
      displayName: "Shop Owner",
      password: "too-short",
      confirmPassword: "too-short",
    })).toEqual({ valid: false, error: "Password must be at least 12 characters." });

    expect(validateOwnerCredentials({
      username: "owner",
      displayName: "Shop Owner",
      password: "long-enough-password",
      confirmPassword: "different-password",
    })).toEqual({ valid: false, error: "Passwords do not match." });
  });

  it("reads only valid positive trusted-workstation user IDs", () => {
    const storage = (value: string | null) => ({ getItem: () => value });
    expect(readTrustedWorkstationUserId(storage("42"))).toBe(42);
    expect(readTrustedWorkstationUserId(storage("0"))).toBeNull();
    expect(readTrustedWorkstationUserId(storage("not-a-number"))).toBeNull();
    expect(readTrustedWorkstationUserId(storage(null))).toBeNull();
  });
});

// ── Role-Based Access Control ────────────────────────────────────────────────

describe("Permissions - canAccess", () => {
  const allActions: Action[] = [
    "view_orders", "create_orders", "edit_orders", "delete_orders",
    "view_invoices", "create_invoices", "edit_invoices",
    "view_reports", "manage_users", "change_settings",
    "view_customers", "create_customers", "edit_customers",
    "view_designs", "create_designs", "edit_designs",
    "manage_production", "manage_inventory",
  ];

  describe("Owner role", () => {
    it("has access to all actions", () => {
      for (const action of allActions) {
        expect(canAccess("owner", action)).toBe(true);
      }
    });
  });

  describe("Manager role", () => {
    it("can view and create orders, invoices, and reports", () => {
      expect(canAccess("manager", "view_orders")).toBe(true);
      expect(canAccess("manager", "create_orders")).toBe(true);
      expect(canAccess("manager", "create_invoices")).toBe(true);
      expect(canAccess("manager", "view_reports")).toBe(true);
    });

    it("can delete orders", () => {
      expect(canAccess("manager", "delete_orders")).toBe(true);
    });

    it("cannot manage users or change settings", () => {
      expect(canAccess("manager", "manage_users")).toBe(false);
      expect(canAccess("manager", "change_settings")).toBe(false);
    });
  });

  describe("Operator role", () => {
    it("can view and create orders, customers, designs", () => {
      expect(canAccess("operator", "view_orders")).toBe(true);
      expect(canAccess("operator", "create_orders")).toBe(true);
      expect(canAccess("operator", "view_customers")).toBe(true);
      expect(canAccess("operator", "create_customers")).toBe(true);
      expect(canAccess("operator", "view_designs")).toBe(true);
    });

    it("can view invoices but not create or edit them", () => {
      expect(canAccess("operator", "view_invoices")).toBe(true);
      expect(canAccess("operator", "create_invoices")).toBe(false);
      expect(canAccess("operator", "edit_invoices")).toBe(false);
    });

    it("cannot view reports", () => {
      expect(canAccess("operator", "view_reports")).toBe(false);
    });

    it("cannot delete orders", () => {
      expect(canAccess("operator", "delete_orders")).toBe(false);
    });

    it("cannot manage users or change settings", () => {
      expect(canAccess("operator", "manage_users")).toBe(false);
      expect(canAccess("operator", "change_settings")).toBe(false);
    });

    it("can manage production and inventory", () => {
      expect(canAccess("operator", "manage_production")).toBe(true);
      expect(canAccess("operator", "manage_inventory")).toBe(true);
    });
  });
});

describe("Permissions - getAllowedActions", () => {
  it("returns more actions for higher roles", () => {
    const operatorActions = getAllowedActions("operator");
    const managerActions = getAllowedActions("manager");
    const ownerActions = getAllowedActions("owner");

    expect(operatorActions.length).toBeLessThan(managerActions.length);
    expect(managerActions.length).toBeLessThan(ownerActions.length);
  });

  it("operator actions are a subset of manager actions", () => {
    const operatorActions = new Set(getAllowedActions("operator"));
    const managerActions = new Set(getAllowedActions("manager"));

    for (const action of operatorActions) {
      expect(managerActions.has(action)).toBe(true);
    }
  });

  it("manager actions are a subset of owner actions", () => {
    const managerActions = new Set(getAllowedActions("manager"));
    const ownerActions = new Set(getAllowedActions("owner"));

    for (const action of managerActions) {
      expect(ownerActions.has(action)).toBe(true);
    }
  });
});
