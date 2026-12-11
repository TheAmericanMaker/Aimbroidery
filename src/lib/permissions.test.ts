/**
 * Tests for role-based access control.
 *
 * AUDIT-2026-04-22.md §3 flagged permissions.ts as having no colocated
 * tests. Given that an RBAC regression is a privilege-escalation bug,
 * this file walks the full role × action matrix explicitly.
 */

import { describe, expect, it } from "vitest";
import {
  canAccess,
  getAllowedActions,
  type Action,
  type UserRole,
} from "./permissions";

const ALL_ROLES: UserRole[] = ["operator", "manager", "owner"];

const ALL_ACTIONS: Action[] = [
  "view_orders",
  "create_orders",
  "edit_orders",
  "delete_orders",
  "view_invoices",
  "create_invoices",
  "edit_invoices",
  "view_reports",
  "manage_users",
  "change_settings",
  "view_customers",
  "create_customers",
  "edit_customers",
  "view_designs",
  "create_designs",
  "edit_designs",
  "manage_production",
  "manage_inventory",
];

/**
 * Expected permissions by role. This mirrors the spec in permissions.ts
 * intentionally — the test exists to catch unintended regressions to
 * that table.
 */
const EXPECTED: Record<UserRole, Set<Action>> = {
  operator: new Set([
    "view_orders",
    "create_orders",
    "edit_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "manage_production",
    "manage_inventory",
  ]),
  manager: new Set([
    "view_orders",
    "create_orders",
    "edit_orders",
    "delete_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "create_invoices",
    "edit_invoices",
    "view_reports",
    "manage_production",
    "manage_inventory",
  ]),
  owner: new Set([
    "view_orders",
    "create_orders",
    "edit_orders",
    "delete_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "create_invoices",
    "edit_invoices",
    "view_reports",
    "manage_users",
    "change_settings",
    "manage_production",
    "manage_inventory",
  ]),
};

describe("canAccess — full role × action matrix", () => {
  for (const role of ALL_ROLES) {
    for (const action of ALL_ACTIONS) {
      const expected = EXPECTED[role].has(action);
      it(`${role} ${expected ? "can" : "cannot"} ${action}`, () => {
        expect(canAccess(role, action)).toBe(expected);
      });
    }
  }
});

describe("cascading role hierarchy (operator ⊂ manager ⊂ owner)", () => {
  it("every operator permission is also a manager permission", () => {
    for (const action of EXPECTED.operator) {
      expect(canAccess("manager", action)).toBe(true);
    }
  });

  it("every manager permission is also an owner permission", () => {
    for (const action of EXPECTED.manager) {
      expect(canAccess("owner", action)).toBe(true);
    }
  });

  it("every operator permission is also an owner permission", () => {
    for (const action of EXPECTED.operator) {
      expect(canAccess("owner", action)).toBe(true);
    }
  });
});

describe("sensitive actions are owner-only", () => {
  it("manage_users is owner-only", () => {
    expect(canAccess("owner", "manage_users")).toBe(true);
    expect(canAccess("manager", "manage_users")).toBe(false);
    expect(canAccess("operator", "manage_users")).toBe(false);
  });

  it("change_settings is owner-only", () => {
    expect(canAccess("owner", "change_settings")).toBe(true);
    expect(canAccess("manager", "change_settings")).toBe(false);
    expect(canAccess("operator", "change_settings")).toBe(false);
  });
});

describe("manager-only (not operator) actions", () => {
  it.each([
    "delete_orders",
    "create_invoices",
    "edit_invoices",
    "view_reports",
  ] as const)("manager can %s, operator cannot", (action) => {
    expect(canAccess("manager", action)).toBe(true);
    expect(canAccess("operator", action)).toBe(false);
  });
});

describe("getAllowedActions — returns the full set per role", () => {
  it("operator has 12 actions", () => {
    expect(getAllowedActions("operator")).toHaveLength(12);
  });

  it("manager has 16 actions", () => {
    expect(getAllowedActions("manager")).toHaveLength(16);
  });

  it("owner has 18 actions (the full set)", () => {
    expect(getAllowedActions("owner")).toHaveLength(18);
  });

  it("returned set matches the authoritative table for each role", () => {
    for (const role of ALL_ROLES) {
      const allowed = new Set(getAllowedActions(role));
      expect(allowed).toEqual(EXPECTED[role]);
    }
  });
});

describe("unknown role handling", () => {
  it("canAccess returns false for an unknown role", () => {
    // Passing an unknown role through a cast — callers may come from
    // untrusted data (e.g. a corrupted session) and we must fail closed.
    expect(canAccess("admin" as UserRole, "view_orders")).toBe(false);
  });

  it("getAllowedActions returns [] for an unknown role", () => {
    expect(getAllowedActions("admin" as UserRole)).toEqual([]);
  });
});
