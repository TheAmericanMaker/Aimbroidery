/**
 * Tests for the email module.
 *
 * These tests verify:
 * - SMTP config detection logic
 * - Email template interpolation for email sending
 * - Fallback behavior when SMTP is not configured
 * - Email history query building
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the database module before importing email
vi.mock("./database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
}));

// Mock the settings repo
vi.mock("./repositories", () => ({
  settingsRepo: {
    getMultiple: vi.fn(),
    get: vi.fn(),
  },
}));

// Mock tauri opener
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

// Mock tauri invoke
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { getSmtpConfig, isSmtpConfigured, sendEmail, getEmailHistory, getEntityEmails } from "./email";
import { settingsRepo } from "./repositories";
import { query, execute } from "./database";
import { openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";

const mockSettingsRepo = vi.mocked(settingsRepo);
const mockQuery = vi.mocked(query);
const mockExecute = vi.mocked(execute);
const mockOpenUrl = vi.mocked(openUrl);
const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
  vi.clearAllMocks();
});

// ── SMTP Config ─────────────────────────────────────────────────────────────

describe("getSmtpConfig", () => {
  it("returns null when host is empty", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "",
      smtp_port: "587",
      smtp_from_email: "test@example.com",
    });
    expect(await getSmtpConfig()).toBeNull();
  });

  it("returns null when from_email is empty", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.example.com",
      smtp_port: "587",
      smtp_from_email: "",
    });
    expect(await getSmtpConfig()).toBeNull();
  });

  it("returns config when host and from_email are set", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.gmail.com",
      smtp_port: "587",
      smtp_username: "user@gmail.com",
      smtp_password: "secret",
      smtp_tls: "starttls",
      smtp_from_name: "My Shop",
      smtp_from_email: "noreply@myshop.com",
    });

    const config = await getSmtpConfig();
    expect(config).toEqual({
      host: "smtp.gmail.com",
      port: 587,
      username: "user@gmail.com",
      password: "secret",
      tls: "starttls",
      from_name: "My Shop",
      from_email: "noreply@myshop.com",
    });
  });

  it("uses defaults for missing optional fields", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "mail.example.com",
      smtp_from_email: "me@example.com",
    });

    const config = await getSmtpConfig();
    expect(config).not.toBeNull();
    expect(config!.port).toBe(587);
    expect(config!.username).toBe("");
    expect(config!.tls).toBe("starttls");
  });
});

describe("isSmtpConfigured", () => {
  it("returns false when not configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({});
    expect(await isSmtpConfigured()).toBe(false);
  });

  it("returns true when configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.test.com",
      smtp_from_email: "test@test.com",
    });
    expect(await isSmtpConfigured()).toBe(true);
  });
});

// ── sendEmail fallback ──────────────────────────────────────────────────────

describe("sendEmail", () => {
  it("falls back to mailto when SMTP is not configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({});
    mockOpenUrl.mockResolvedValue(undefined);

    const result = await sendEmail({
      to: "customer@example.com",
      subject: "Test",
      body: "Hello",
    });

    expect(result.method).toBe("mailto");
    expect(result.sent).toBe(false);
    expect(mockOpenUrl).toHaveBeenCalledWith(
      expect.stringContaining("mailto:")
    );
  });

  it("sends via SMTP when configured and invoke succeeds", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.test.com",
      smtp_port: "587",
      smtp_from_email: "sender@test.com",
      smtp_username: "user",
      smtp_password: "pass",
      smtp_tls: "starttls",
      smtp_from_name: "Test",
    });
    mockInvoke.mockResolvedValue({ success: true, message: "Email sent successfully" });
    mockExecute.mockResolvedValue(undefined as any);

    const result = await sendEmail({
      to: "customer@example.com",
      subject: "Test Subject",
      body: "Test Body",
    });

    expect(result.method).toBe("smtp");
    expect(result.sent).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("send_email", {
      request: expect.objectContaining({
        to_email: "customer@example.com",
        subject: "Test Subject",
        body: "Test Body",
      }),
    });
  });

  it("logs email to database after SMTP send", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.test.com",
      smtp_port: "587",
      smtp_from_email: "sender@test.com",
    });
    mockInvoke.mockResolvedValue({ success: true, message: "OK" });
    mockExecute.mockResolvedValue(undefined as any);

    await sendEmail({
      to: "customer@example.com",
      toName: "John",
      subject: "Invoice",
      body: "Please pay",
      templateType: "order_status_completed",
      entityType: "order",
      entityId: 42,
    });

    expect(mockExecute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO email_log"),
      expect.arrayContaining(["customer@example.com", "John", "Invoice", "Please pay", "sent"])
    );
  });

  it("reports failure when SMTP returns success=false", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.test.com",
      smtp_port: "587",
      smtp_from_email: "sender@test.com",
    });
    mockInvoke.mockResolvedValue({ success: false, message: "Auth failed" });
    mockExecute.mockResolvedValue(undefined as any);

    const result = await sendEmail({
      to: "customer@example.com",
      subject: "Test",
      body: "Body",
    });

    expect(result.method).toBe("smtp");
    expect(result.sent).toBe(false);
    expect(result.error).toBe("Auth failed");
  });

  it("falls back to mailto when invoke throws", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      smtp_host: "smtp.test.com",
      smtp_port: "587",
      smtp_from_email: "sender@test.com",
    });
    mockInvoke.mockRejectedValue(new Error("Command not found"));
    mockOpenUrl.mockResolvedValue(undefined);

    const result = await sendEmail({
      to: "customer@example.com",
      subject: "Test",
      body: "Body",
    });

    expect(result.method).toBe("mailto");
    expect(result.sent).toBe(false);
    expect(mockOpenUrl).toHaveBeenCalled();
  });
});

// ── Email history ───────────────────────────────────────────────────────────

describe("getEmailHistory", () => {
  it("queries email_log with default limit", async () => {
    mockQuery.mockResolvedValue([]);
    const results = await getEmailHistory();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("email_log"),
      [50, 0]
    );
    expect(results).toEqual([]);
  });

  it("passes custom limit and offset", async () => {
    mockQuery.mockResolvedValue([]);
    await getEmailHistory(10, 20);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("email_log"),
      [10, 20]
    );
  });
});

describe("getEntityEmails", () => {
  it("filters by entity type and id", async () => {
    mockQuery.mockResolvedValue([]);
    await getEntityEmails("order", 5);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("entity_type = $1 AND entity_id = $2"),
      ["order", 5]
    );
  });
});
