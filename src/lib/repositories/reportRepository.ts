import { query } from "../database";

// Types
export interface RevenueRow {
  period: string;
  revenue: number;
  count: number;
}

export interface CustomerRow {
  customer_id: number;
  customer_name: string;
  order_count: number;
  total_revenue: number;
}

export interface DesignRow {
  design_id: number;
  design_name: string;
  order_count: number;
}

export interface SummaryStats {
  totalRevenue: number;
  totalPaid: number;
  totalOutstanding: number;
  invoiceCount: number;
  orderCount: number;
  avgOrderValue: number;
}

export interface ProfitRow {
  order_id: number;
  order_number: string;
  customer_name: string;
  revenue: number;
  expenses: number;
  profit: number;
  margin_pct: number;
}

export interface AgingRow {
  invoice_id: number;
  invoice_number: string;
  customer_name: string;
  total: number;
  issue_date: string;
  due_date: string;
  days_overdue: number;
  bucket: string;
}

export interface AgingSummary {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  total: number;
}

export interface TaxRow {
  period: string;
  taxable_revenue: number;
  tax_collected: number;
  invoice_count: number;
}

export interface DesignPopularityRow {
  design_id: number;
  design_name: string;
  customer_count: number;
  order_count: number;
  total_quantity: number;
  total_revenue: number;
}

interface DateRange {
  startDate?: string | null;
  endDate?: string | null;
}

function buildDateClause(column: string, range: DateRange, params: unknown[]): string {
  let clause = "";
  if (range.startDate) {
    params.push(range.startDate);
    clause += ` AND ${column} >= $${params.length}`;
  }
  if (range.endDate) {
    params.push(range.endDate);
    clause += ` AND ${column} <= $${params.length}`;
  }
  return clause;
}

export async function getSummaryStats(range: DateRange = {}): Promise<SummaryStats> {
  const invParams: unknown[] = [];
  const invDateClause = buildDateClause("issue_date", range, invParams);

  const [inv] = await query<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total), 0) as total, COUNT(*) as count FROM invoices WHERE deleted_at IS NULL AND status != 'cancelled'${invDateClause}`,
    invParams
  );
  const paidParams: unknown[] = [];
  const paidDateClause = buildDateClause("issue_date", range, paidParams);
  const [paid] = await query<{ total: number }>(
    `SELECT COALESCE(SUM(total), 0) as total FROM invoices WHERE deleted_at IS NULL AND status = 'paid'${paidDateClause}`,
    paidParams
  );
  const outParams: unknown[] = [];
  const outDateClause = buildDateClause("issue_date", range, outParams);
  const [outstanding] = await query<{ total: number }>(
    `SELECT COALESCE(SUM(total), 0) as total FROM invoices WHERE deleted_at IS NULL AND status IN ('sent', 'overdue')${outDateClause}`,
    outParams
  );
  const ordParams: unknown[] = [];
  const ordDateClause = buildDateClause("order_date", range, ordParams);
  const [orders] = await query<{ count: number; avg_val: number }>(
    `SELECT COUNT(*) as count, COALESCE(AVG(total_price), 0) as avg_val FROM orders WHERE deleted_at IS NULL AND status != 'cancelled'${ordDateClause}`,
    ordParams
  );

  return {
    totalRevenue: inv?.total || 0,
    totalPaid: paid?.total || 0,
    totalOutstanding: outstanding?.total || 0,
    invoiceCount: inv?.count || 0,
    orderCount: orders?.count || 0,
    avgOrderValue: orders?.avg_val || 0,
  };
}

export async function getRevenue(period: "month" | "quarter" | "year", range: DateRange = {}): Promise<RevenueRow[]> {
  let groupExpr: string;

  switch (period) {
    case "month":
      groupExpr = "strftime('%Y-%m', i.issue_date)";
      break;
    case "quarter":
      groupExpr = "strftime('%Y', i.issue_date) || '-Q' || ((CAST(strftime('%m', i.issue_date) AS INTEGER) - 1) / 3 + 1)";
      break;
    case "year":
      groupExpr = "strftime('%Y', i.issue_date)";
      break;
  }

  const params: unknown[] = [];
  const dateClause = buildDateClause("i.issue_date", range, params);

  return await query<RevenueRow>(
    `SELECT ${groupExpr} as period, SUM(total) as revenue, COUNT(*) as count
     FROM invoices i
     WHERE i.deleted_at IS NULL AND i.status IN ('paid', 'sent', 'overdue') AND i.issue_date IS NOT NULL${dateClause}
     GROUP BY ${groupExpr}
     ORDER BY period DESC
     LIMIT 12`,
    params
  );
}

export async function getTopCustomers(limit: number = 10, range: DateRange = {}): Promise<CustomerRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);
  params.push(limit);

  return await query<CustomerRow>(
    `SELECT o.customer_id, c.name as customer_name, COUNT(*) as order_count,
       COALESCE(SUM(o.total_price), 0) as total_revenue
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled'${dateClause}
     GROUP BY o.customer_id
     ORDER BY total_revenue DESC
     LIMIT $${params.length}`,
    params
  );
}

export async function getTopDesigns(limit: number = 10, range: DateRange = {}): Promise<DesignRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);
  params.push(limit);

  return await query<DesignRow>(
    `SELECT oli.design_id, d.name as design_name, COUNT(DISTINCT oli.order_id) as order_count
     FROM order_line_items oli
     JOIN designs d ON d.id = oli.design_id
     JOIN orders o ON o.id = oli.order_id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled'${dateClause}
     GROUP BY oli.design_id
     ORDER BY order_count DESC
     LIMIT $${params.length}`,
    params
  );
}

// --- Phase 12: Profit reports ---

export interface ProfitCustomerRow {
  customer_id: number;
  customer_name: string;
  order_count: number;
  revenue: number;
  expenses: number;
  profit: number;
  margin_pct: number;
}

export interface ProfitMonthRow {
  period: string;
  revenue: number;
  expenses: number;
  profit: number;
  margin_pct: number;
}

export async function getProfitMargins(range: DateRange = {}): Promise<ProfitRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<ProfitRow>(
    `SELECT o.id as order_id, o.order_number, c.name as customer_name,
       COALESCE(o.total_price, 0) as revenue,
       COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0) as expenses,
       COALESCE(o.total_price, 0) - (COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)) as profit,
       CASE WHEN COALESCE(o.total_price, 0) > 0
         THEN ROUND((COALESCE(o.total_price, 0) - (COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0))) / o.total_price * 100, 1)
         ELSE 0 END as margin_pct
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN (SELECT order_id, SUM(total_cost) as expense_total FROM job_expenses GROUP BY order_id) je ON je.order_id = o.id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled' AND o.total_price IS NOT NULL${dateClause}
     ORDER BY margin_pct ASC`,
    params
  );
}

export async function getProfitByCustomer(range: DateRange = {}): Promise<ProfitCustomerRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<ProfitCustomerRow>(
    `SELECT o.customer_id, c.name as customer_name, COUNT(*) as order_count,
       COALESCE(SUM(o.total_price), 0) as revenue,
       COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0) as expenses,
       COALESCE(SUM(o.total_price), 0) - COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0) as profit,
       CASE WHEN COALESCE(SUM(o.total_price), 0) > 0
         THEN ROUND((COALESCE(SUM(o.total_price), 0) - COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0)) / SUM(o.total_price) * 100, 1)
         ELSE 0 END as margin_pct
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN (SELECT order_id, SUM(total_cost) as expense_total FROM job_expenses GROUP BY order_id) je ON je.order_id = o.id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled' AND o.total_price IS NOT NULL${dateClause}
     GROUP BY o.customer_id
     ORDER BY profit DESC`,
    params
  );
}

export async function getProfitByMonth(range: DateRange = {}): Promise<ProfitMonthRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<ProfitMonthRow>(
    `SELECT strftime('%Y-%m', o.order_date) as period,
       COALESCE(SUM(o.total_price), 0) as revenue,
       COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0) as expenses,
       COALESCE(SUM(o.total_price), 0) - COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0) as profit,
       CASE WHEN COALESCE(SUM(o.total_price), 0) > 0
         THEN ROUND((COALESCE(SUM(o.total_price), 0) - COALESCE(SUM(COALESCE(je.expense_total, 0) + COALESCE(o.garment_cost * o.quantity, 0)), 0)) / SUM(o.total_price) * 100, 1)
         ELSE 0 END as margin_pct
     FROM orders o
     LEFT JOIN (SELECT order_id, SUM(total_cost) as expense_total FROM job_expenses GROUP BY order_id) je ON je.order_id = o.id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled' AND o.total_price IS NOT NULL AND o.order_date IS NOT NULL${dateClause}
     GROUP BY strftime('%Y-%m', o.order_date)
     ORDER BY period DESC
     LIMIT 24`,
    params
  );
}

export async function getAgingReceivables(): Promise<AgingRow[]> {
  return await query<AgingRow>(
    `SELECT i.id as invoice_id, i.invoice_number, c.name as customer_name,
       i.total, i.issue_date, i.due_date,
       CAST(MAX(julianday('now') - julianday(i.due_date), 0) AS INTEGER) as days_overdue,
       CASE
         WHEN julianday('now') < julianday(i.due_date) THEN 'current'
         WHEN julianday('now') - julianday(i.due_date) <= 30 THEN '1_30'
         WHEN julianday('now') - julianday(i.due_date) <= 60 THEN '31_60'
         WHEN julianday('now') - julianday(i.due_date) <= 90 THEN '61_90'
         ELSE '90_plus'
       END as bucket
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE i.deleted_at IS NULL AND i.status IN ('sent', 'overdue') AND i.due_date IS NOT NULL
     ORDER BY days_overdue DESC`
  );
}

export async function getAgingSummary(): Promise<AgingSummary> {
  const rows = await query<{ bucket: string; bucket_total: number }>(
    `SELECT
       CASE
         WHEN julianday('now') < julianday(i.due_date) THEN 'current'
         WHEN julianday('now') - julianday(i.due_date) <= 30 THEN 'd1_30'
         WHEN julianday('now') - julianday(i.due_date) <= 60 THEN 'd31_60'
         WHEN julianday('now') - julianday(i.due_date) <= 90 THEN 'd61_90'
         ELSE 'd90_plus'
       END as bucket,
       COALESCE(SUM(i.total), 0) as bucket_total
     FROM invoices i
     WHERE i.deleted_at IS NULL AND i.status IN ('sent', 'overdue') AND i.due_date IS NOT NULL
     GROUP BY bucket`
  );

  const summary: AgingSummary = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  for (const r of rows) {
    (summary as unknown as Record<string, number>)[r.bucket] = r.bucket_total;
    summary.total += r.bucket_total;
  }
  return summary;
}

export async function getTaxSummary(range: DateRange = {}): Promise<TaxRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("i.issue_date", range, params);

  return await query<TaxRow>(
    `SELECT strftime('%Y-%m', i.issue_date) as period,
       COALESCE(SUM(i.subtotal), 0) as taxable_revenue,
       COALESCE(SUM(i.tax_amount), 0) as tax_collected,
       COUNT(*) as invoice_count
     FROM invoices i
     WHERE i.deleted_at IS NULL AND i.status != 'cancelled' AND i.issue_date IS NOT NULL${dateClause}
     GROUP BY strftime('%Y-%m', i.issue_date)
     ORDER BY period DESC
     LIMIT 24`,
    params
  );
}

// --- Phase 17: Production Analytics ---

export interface ThroughputRow {
  period: string;
  completed: number;
  delivered: number;
}

export interface TurnaroundRow {
  order_id: number;
  order_number: string;
  garment_type: string | null;
  approved_at: string | null;
  completed_at: string | null;
  turnaround_days: number;
}

export interface MachineUtilRow {
  machine: string;
  order_count: number;
  total_quantity: number;
}

export interface RushAnalysisRow {
  customer_name: string;
  rush_count: number;
  total_count: number;
  rush_pct: number;
  avg_rush_premium: number;
}

export interface OnTimeRow {
  on_time: number;
  late: number;
  no_due_date: number;
  on_time_pct: number;
}

export interface BottleneckRow {
  status: string;
  avg_days_in_status: number;
  order_count: number;
}

export interface ProductionSummary {
  completedThisMonth: number;
  avgTurnaroundDays: number;
  rushPct: number;
  onTimePct: number;
}

/** Orders completed per period (month) for trend charts. */
export async function getThroughput(range: DateRange = {}): Promise<ThroughputRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("sc.changed_at", range, params);

  return await query<ThroughputRow>(
    `SELECT strftime('%Y-%m', sc.changed_at) as period,
       SUM(CASE WHEN sc.new_status = 'completed' THEN 1 ELSE 0 END) as completed,
       SUM(CASE WHEN sc.new_status = 'delivered' THEN 1 ELSE 0 END) as delivered
     FROM status_changes sc
     WHERE sc.entity_type = 'order'
       AND sc.new_status IN ('completed', 'delivered')${dateClause}
     GROUP BY strftime('%Y-%m', sc.changed_at)
     ORDER BY period ASC
     LIMIT 12`,
    params
  );
}

/** Turnaround time: days from approved → completed for each order. */
export async function getTurnaroundTimes(range: DateRange = {}): Promise<TurnaroundRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("approved.changed_at", range, params);

  return await query<TurnaroundRow>(
    `SELECT o.id as order_id, o.order_number, o.garment_type,
       approved.changed_at as approved_at,
       completed.changed_at as completed_at,
       CAST(julianday(completed.changed_at) - julianday(approved.changed_at) AS INTEGER) as turnaround_days
     FROM orders o
     JOIN status_changes approved ON approved.entity_type = 'order' AND approved.entity_id = o.id AND approved.new_status = 'approved'
     JOIN status_changes completed ON completed.entity_type = 'order' AND completed.entity_id = o.id AND completed.new_status = 'completed'
     WHERE o.deleted_at IS NULL${dateClause}
     ORDER BY turnaround_days DESC`,
    params
  );
}

/** Machine utilization: order count per machine assignment. */
export async function getMachineUtilization(range: DateRange = {}): Promise<MachineUtilRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<MachineUtilRow>(
    `SELECT o.machine_assignment as machine, COUNT(*) as order_count,
       COALESCE(SUM(o.quantity), 0) as total_quantity
     FROM orders o
     WHERE o.deleted_at IS NULL AND o.machine_assignment IS NOT NULL AND o.machine_assignment != ''
       AND o.status != 'cancelled'${dateClause}
     GROUP BY o.machine_assignment
     ORDER BY order_count DESC`,
    params
  );
}

/** Rush order analysis by customer. */
export async function getRushAnalysis(range: DateRange = {}): Promise<RushAnalysisRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<RushAnalysisRow>(
    `SELECT c.name as customer_name,
       SUM(CASE WHEN o.rush = 1 THEN 1 ELSE 0 END) as rush_count,
       COUNT(*) as total_count,
       ROUND(SUM(CASE WHEN o.rush = 1 THEN 1.0 ELSE 0 END) / COUNT(*) * 100, 1) as rush_pct,
       COALESCE(AVG(CASE WHEN o.rush = 1 THEN o.total_price ELSE NULL END), 0) as avg_rush_premium
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled'${dateClause}
     GROUP BY o.customer_id
     HAVING rush_count > 0
     ORDER BY rush_count DESC`,
    params
  );
}

/** On-time delivery rate: completed before vs. after due date. */
export async function getOnTimeRate(range: DateRange = {}): Promise<OnTimeRow> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  const rows = await query<{ on_time: number; late: number; no_due_date: number }>(
    `SELECT
       SUM(CASE WHEN o.due_date IS NOT NULL AND completed.changed_at <= o.due_date THEN 1 ELSE 0 END) as on_time,
       SUM(CASE WHEN o.due_date IS NOT NULL AND completed.changed_at > o.due_date THEN 1 ELSE 0 END) as late,
       SUM(CASE WHEN o.due_date IS NULL THEN 1 ELSE 0 END) as no_due_date
     FROM orders o
     JOIN status_changes completed ON completed.entity_type = 'order' AND completed.entity_id = o.id AND completed.new_status = 'completed'
     WHERE o.deleted_at IS NULL${dateClause}`,
    params
  );

  const r = rows[0] || { on_time: 0, late: 0, no_due_date: 0 };
  const total = (r.on_time || 0) + (r.late || 0);
  return {
    on_time: r.on_time || 0,
    late: r.late || 0,
    no_due_date: r.no_due_date || 0,
    on_time_pct: total > 0 ? Math.round(((r.on_time || 0) / total) * 100) : 0,
  };
}

/** Bottleneck identification: average time orders spend in each status. */
export async function getBottlenecks(range: DateRange = {}): Promise<BottleneckRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("sc1.changed_at", range, params);

  return await query<BottleneckRow>(
    `SELECT sc1.new_status as status,
       ROUND(AVG(julianday(sc2.changed_at) - julianday(sc1.changed_at)), 1) as avg_days_in_status,
       COUNT(*) as order_count
     FROM status_changes sc1
     JOIN status_changes sc2 ON sc2.entity_type = 'order' AND sc2.entity_id = sc1.entity_id
       AND sc2.old_status = sc1.new_status
       AND sc2.id > sc1.id
     WHERE sc1.entity_type = 'order'
       AND sc1.new_status IN ('quote', 'approved', 'in_production')${dateClause}
     GROUP BY sc1.new_status
     ORDER BY avg_days_in_status DESC`,
    params
  );
}

/** High-level production summary for dashboard widgets. */
export async function getProductionSummary(): Promise<ProductionSummary> {
  const thisMonth = new Date().toISOString().slice(0, 7); // YYYY-MM

  const [completed] = await query<{ count: number }>(
    `SELECT COUNT(*) as count FROM status_changes
     WHERE entity_type = 'order' AND new_status = 'completed'
       AND strftime('%Y-%m', changed_at) = $1`,
    [thisMonth]
  );

  const [avgTurn] = await query<{ avg_days: number }>(
    `SELECT COALESCE(AVG(julianday(completed.changed_at) - julianday(approved.changed_at)), 0) as avg_days
     FROM status_changes approved
     JOIN status_changes completed ON completed.entity_type = 'order' AND completed.entity_id = approved.entity_id AND completed.new_status = 'completed'
     WHERE approved.entity_type = 'order' AND approved.new_status = 'approved'`
  );

  const [rushStats] = await query<{ rush_pct: number }>(
    `SELECT COALESCE(ROUND(SUM(CASE WHEN rush = 1 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100, 1), 0) as rush_pct
     FROM orders WHERE deleted_at IS NULL AND status != 'cancelled'`
  );

  const [onTime] = await query<{ on_time: number; total: number }>(
    `SELECT
       SUM(CASE WHEN o.due_date IS NOT NULL AND completed.changed_at <= o.due_date THEN 1 ELSE 0 END) as on_time,
       SUM(CASE WHEN o.due_date IS NOT NULL THEN 1 ELSE 0 END) as total
     FROM orders o
     JOIN status_changes completed ON completed.entity_type = 'order' AND completed.entity_id = o.id AND completed.new_status = 'completed'
     WHERE o.deleted_at IS NULL`
  );

  return {
    completedThisMonth: completed?.count || 0,
    avgTurnaroundDays: Math.round((avgTurn?.avg_days || 0) * 10) / 10,
    rushPct: rushStats?.rush_pct || 0,
    onTimePct: onTime?.total ? Math.round(((onTime.on_time || 0) / onTime.total) * 100) : 0,
  };
}

export async function getDesignPopularity(range: DateRange = {}): Promise<DesignPopularityRow[]> {
  const params: unknown[] = [];
  const dateClause = buildDateClause("o.order_date", range, params);

  return await query<DesignPopularityRow>(
    `SELECT oli.design_id, d.name as design_name,
       COUNT(DISTINCT o.customer_id) as customer_count,
       COUNT(DISTINCT oli.order_id) as order_count,
       COALESCE(SUM(oli.quantity), 0) as total_quantity,
       COALESCE(SUM(oli.quantity * oli.unit_price), 0) as total_revenue
     FROM order_line_items oli
     JOIN designs d ON d.id = oli.design_id
     JOIN orders o ON o.id = oli.order_id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled'${dateClause}
     GROUP BY oli.design_id
     ORDER BY total_revenue DESC`,
    params
  );
}
