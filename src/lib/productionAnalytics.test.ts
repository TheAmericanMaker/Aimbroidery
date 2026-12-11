/**
 * Tests for production analytics queries (Phase 17).
 *
 * Verifies that each analytics function calls the correct SQL queries
 * with proper parameters and transforms results correctly.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
}));

import {
  getThroughput,
  getTurnaroundTimes,
  getMachineUtilization,
  getRushAnalysis,
  getOnTimeRate,
  getBottlenecks,
  getProductionSummary,
} from "./repositories/reportRepository";
import { query } from "./database";

const mockQuery = vi.mocked(query);

beforeEach(() => {
  vi.clearAllMocks();
});

// ── Throughput ───────────────────────────────────────────────────────────────

describe("getThroughput", () => {
  it("queries status_changes for completed/delivered", async () => {
    mockQuery.mockResolvedValue([
      { period: "2025-01", completed: 5, delivered: 3 },
      { period: "2025-02", completed: 8, delivered: 6 },
    ]);
    const result = await getThroughput();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("status_changes"),
      expect.any(Array)
    );
    expect(result).toHaveLength(2);
    expect(result[0].completed).toBe(5);
  });

  it("applies date range filter", async () => {
    mockQuery.mockResolvedValue([]);
    await getThroughput({ startDate: "2025-01-01", endDate: "2025-12-31" });
    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toContain("$1");
    expect(sql).toContain("$2");
    expect(mockQuery.mock.calls[0][1]).toEqual(["2025-01-01", "2025-12-31"]);
  });
});

// ── Turnaround Times ────────────────────────────────────────────────────────

describe("getTurnaroundTimes", () => {
  it("joins approved and completed status changes", async () => {
    mockQuery.mockResolvedValue([
      { order_id: 1, order_number: "ORD-001", garment_type: "T-Shirt", approved_at: "2025-01-01", completed_at: "2025-01-04", turnaround_days: 3 },
    ]);
    const result = await getTurnaroundTimes();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("approved"),
      expect.any(Array)
    );
    expect(result[0].turnaround_days).toBe(3);
  });
});

// ── Machine Utilization ─────────────────────────────────────────────────────

describe("getMachineUtilization", () => {
  it("groups orders by machine_assignment", async () => {
    mockQuery.mockResolvedValue([
      { machine: "Machine 1", order_count: 10, total_quantity: 50 },
      { machine: "Machine 2", order_count: 7, total_quantity: 35 },
    ]);
    const result = await getMachineUtilization();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("machine_assignment"),
      expect.any(Array)
    );
    expect(result).toHaveLength(2);
    expect(result[0].order_count).toBe(10);
  });
});

// ── Rush Analysis ───────────────────────────────────────────────────────────

describe("getRushAnalysis", () => {
  it("calculates rush percentages by customer", async () => {
    mockQuery.mockResolvedValue([
      { customer_name: "Acme Corp", rush_count: 3, total_count: 10, rush_pct: 30, avg_rush_premium: 150 },
    ]);
    const result = await getRushAnalysis();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("rush"),
      expect.any(Array)
    );
    expect(result[0].rush_pct).toBe(30);
  });
});

// ── On-Time Rate ────────────────────────────────────────────────────────────

describe("getOnTimeRate", () => {
  it("calculates on-time percentage", async () => {
    mockQuery.mockResolvedValue([{ on_time: 8, late: 2, no_due_date: 5 }]);
    const result = await getOnTimeRate();
    expect(result.on_time).toBe(8);
    expect(result.late).toBe(2);
    expect(result.on_time_pct).toBe(80);
  });

  it("handles zero completions", async () => {
    mockQuery.mockResolvedValue([{ on_time: 0, late: 0, no_due_date: 0 }]);
    const result = await getOnTimeRate();
    expect(result.on_time_pct).toBe(0);
  });

  it("handles null values from empty DB", async () => {
    mockQuery.mockResolvedValue([{ on_time: null, late: null, no_due_date: null }]);
    const result = await getOnTimeRate();
    expect(result.on_time).toBe(0);
    expect(result.late).toBe(0);
    expect(result.on_time_pct).toBe(0);
  });
});

// ── Bottlenecks ─────────────────────────────────────────────────────────────

describe("getBottlenecks", () => {
  it("calculates average days per status", async () => {
    mockQuery.mockResolvedValue([
      { status: "in_production", avg_days_in_status: 3.5, order_count: 20 },
      { status: "approved", avg_days_in_status: 1.2, order_count: 20 },
    ]);
    const result = await getBottlenecks();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("avg_days_in_status"),
      expect.any(Array)
    );
    expect(result).toHaveLength(2);
    expect(result[0].avg_days_in_status).toBe(3.5);
  });
});

// ── Production Summary ──────────────────────────────────────────────────────

describe("getProductionSummary", () => {
  it("returns summary with all metrics", async () => {
    // Mock 4 sequential queries
    mockQuery
      .mockResolvedValueOnce([{ count: 12 }]) // completedThisMonth
      .mockResolvedValueOnce([{ avg_days: 3.7 }]) // avgTurnaround
      .mockResolvedValueOnce([{ rush_pct: 15 }]) // rushPct
      .mockResolvedValueOnce([{ on_time: 9, total: 10 }]); // onTime

    const result = await getProductionSummary();
    expect(result.completedThisMonth).toBe(12);
    expect(result.avgTurnaroundDays).toBe(3.7);
    expect(result.rushPct).toBe(15);
    expect(result.onTimePct).toBe(90);
  });

  it("handles empty database gracefully", async () => {
    mockQuery
      .mockResolvedValueOnce([{ count: 0 }])
      .mockResolvedValueOnce([{ avg_days: 0 }])
      .mockResolvedValueOnce([{ rush_pct: 0 }])
      .mockResolvedValueOnce([{ on_time: 0, total: 0 }]);

    const result = await getProductionSummary();
    expect(result.completedThisMonth).toBe(0);
    expect(result.avgTurnaroundDays).toBe(0);
    expect(result.rushPct).toBe(0);
    expect(result.onTimePct).toBe(0);
  });
});
