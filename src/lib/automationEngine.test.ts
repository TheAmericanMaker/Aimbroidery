/**
 * Tests for the Automation Rules Engine (Phase 18).
 *
 * Covers: trigger matching, rule CRUD, execution flow, cooldown, templates.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("./email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ sent: true, method: "smtp" }),
}));

vi.mock("./repositories", () => ({
  settingsRepo: {
    getMultiple: vi.fn().mockResolvedValue({
      business_name: "TestShop",
      business_email: "shop@test.com",
      business_phone: "555-0100",
    }),
  },
}));


vi.mock("./emailTemplates", () => ({
  interpolate: vi.fn((template: string, vars: Record<string, string>) => {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? `{{${key}}}`);
  }),
  buildSignature: vi.fn(() => "Best regards,\nTestShop"),
}));

import {
  matchesTrigger,
  fireTrigger,
  getTriggerLabel,
  getActionLabel,
  RULE_TEMPLATES,
  type AutomationRule,
  type TriggerContext,
} from "./automationEngine";
import { query, execute } from "./database";
import { sendEmail } from "./email";


const mockQuery = vi.mocked(query);
const mockExecute = vi.mocked(execute);
const mockSendEmail = vi.mocked(sendEmail);


beforeEach(() => {
  vi.clearAllMocks();
});

function makeRule(overrides: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 1,
    name: "Test Rule",
    enabled: 1,
    trigger_type: "status_change",
    trigger_entity: "order",
    trigger_filter: JSON.stringify({ new_status: "completed" }),
    action_type: "send_email",
    action_payload: JSON.stringify({ subject: "Order {{order_number}} done", body: "Hi {{customer_name}}" }),
    cooldown_minutes: 60,
    created_at: "2025-01-01",
    updated_at: "2025-01-01",
    ...overrides,
  };
}

// ── matchesTrigger ──────────────────────────────────────────────────────────

describe("matchesTrigger", () => {
  it("matches when trigger type and filter match", () => {
    const rule = makeRule();
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 1,
      old_status: "in_production",
      new_status: "completed",
    };
    expect(matchesTrigger(rule, ctx)).toBe(true);
  });

  it("rejects when trigger type differs", () => {
    const rule = makeRule();
    const ctx: TriggerContext = {
      trigger_type: "invoice_created",
      entity_type: "invoice",
      entity_id: 1,
    };
    expect(matchesTrigger(rule, ctx)).toBe(false);
  });

  it("rejects when entity type differs", () => {
    const rule = makeRule({ trigger_entity: "order" });
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "design",
      entity_id: 1,
      new_status: "completed",
    };
    expect(matchesTrigger(rule, ctx)).toBe(false);
  });

  it("rejects when new_status filter doesn't match", () => {
    const rule = makeRule();
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 1,
      new_status: "approved",
    };
    expect(matchesTrigger(rule, ctx)).toBe(false);
  });

  it("matches when filter has no new_status restriction", () => {
    const rule = makeRule({ trigger_filter: "{}" });
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 1,
      new_status: "anything",
    };
    expect(matchesTrigger(rule, ctx)).toBe(true);
  });

  it("handles old_status filter", () => {
    const rule = makeRule({
      trigger_filter: JSON.stringify({ old_status: "approved", new_status: "in_production" }),
    });
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 1,
      old_status: "approved",
      new_status: "in_production",
    };
    expect(matchesTrigger(rule, ctx)).toBe(true);
  });

  it("rejects when old_status doesn't match", () => {
    const rule = makeRule({
      trigger_filter: JSON.stringify({ old_status: "approved" }),
    });
    const ctx: TriggerContext = {
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 1,
      old_status: "quote",
      new_status: "approved",
    };
    expect(matchesTrigger(rule, ctx)).toBe(false);
  });
});

// ── fireTrigger ──────────────────────────────────────────────────────────

describe("fireTrigger", () => {
  it("executes matching rules", async () => {
    const rule = makeRule();
    mockQuery
      .mockResolvedValueOnce([rule]) // getEnabledRules
      .mockResolvedValueOnce([{ count: 0 }]); // cooldown check

    await fireTrigger({
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 42,
      new_status: "completed",
      entity_data: { customer_email: "test@example.com", customer_name: "John", order_number: "ORD-001" },
    });

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "test@example.com",
        toName: "John",
      })
    );
  });

  it("skips rules on cooldown", async () => {
    const rule = makeRule();
    mockQuery
      .mockResolvedValueOnce([rule]) // getEnabledRules
      .mockResolvedValueOnce([{ count: 1 }]); // cooldown check — on cooldown

    mockExecute.mockResolvedValue(undefined as any);

    await fireTrigger({
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 42,
      new_status: "completed",
      entity_data: { customer_email: "test@example.com" },
    });

    expect(mockSendEmail).not.toHaveBeenCalled();
    // Should log as skipped
    expect(mockExecute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO automation_executions"),
      expect.arrayContaining(["skipped"])
    );
  });

  it("skips non-matching rules", async () => {
    const rule = makeRule({ trigger_filter: JSON.stringify({ new_status: "delivered" }) });
    mockQuery.mockResolvedValueOnce([rule]); // getEnabledRules

    await fireTrigger({
      trigger_type: "status_change",
      entity_type: "order",
      entity_id: 42,
      new_status: "completed",
    });

    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

// ── Labels ──────────────────────────────────────────────────────────────────

describe("getTriggerLabel", () => {
  it("returns human-readable labels", () => {
    expect(getTriggerLabel("status_change")).toBe("Status Change");
    expect(getTriggerLabel("invoice_created")).toBe("Invoice Created");
    expect(getTriggerLabel("inventory_low")).toBe("Inventory Low");
    expect(getTriggerLabel("order_overdue")).toBe("Order Overdue");
    expect(getTriggerLabel("design_approved")).toBe("Design Approved");
  });
});

describe("getActionLabel", () => {
  it("returns human-readable labels", () => {
    expect(getActionLabel("send_email")).toBe("Send Email");
    expect(getActionLabel("update_status")).toBe("Update Status");
    expect(getActionLabel("log_note")).toBe("Log a Note");
  });
});

// ── Templates ───────────────────────────────────────────────────────────────

describe("RULE_TEMPLATES", () => {
  it("has at least 3 templates", () => {
    expect(RULE_TEMPLATES.length).toBeGreaterThanOrEqual(3);
  });

  it("each template has required fields", () => {
    for (const t of RULE_TEMPLATES) {
      expect(t.name).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(t.trigger_type).toBeTruthy();
      expect(t.action_type).toBeTruthy();
    }
  });

  it("includes email on completion template", () => {
    const found = RULE_TEMPLATES.find((t) => t.trigger_type === "status_change" && (t.trigger_filter as any).new_status === "completed");
    expect(found).toBeDefined();
    expect(found!.action_type).toBe("send_email");
  });
});
