import { query, execute } from "../database";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TaskStatus = "pending" | "in_progress" | "done" | "cancelled" | "blocked";
export type TaskPriority = "low" | "normal" | "high" | "urgent";
export type TaskAssignee = "user" | "ai";
export type TaskCategory =
  | "general"
  | "production"
  | "follow_up"
  | "restock"
  | "billing"
  | "prospecting"
  | "admin";

export interface Task {
  id: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigned_to: TaskAssignee;
  assigned_user_id: number | null;
  due_date: string | null;
  due_time: string | null;
  scheduled_date: string | null;
  recurrence: "daily" | "weekly" | "monthly" | null;
  recurrence_end_date: string | null;
  blocked_by: string; // JSON array of task IDs
  linked_entity_type: string | null;
  linked_entity_id: number | null;
  ai_skill: string | null;
  ai_params: string;
  ai_result: string | null;
  ai_executed_at: string | null;
  category: TaskCategory;
  completed_at: string | null;
  completed_by: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskCreateData {
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigned_to?: TaskAssignee;
  assigned_user_id?: number | null;
  due_date?: string | null;
  due_time?: string | null;
  scheduled_date?: string | null;
  recurrence?: "daily" | "weekly" | "monthly" | null;
  recurrence_end_date?: string | null;
  blocked_by?: number[];
  linked_entity_type?: string | null;
  linked_entity_id?: number | null;
  ai_skill?: string | null;
  ai_params?: Record<string, unknown>;
  category?: TaskCategory;
  notes?: string | null;
}

export interface TaskUpdateData {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigned_to?: TaskAssignee;
  assigned_user_id?: number | null;
  due_date?: string | null;
  due_time?: string | null;
  scheduled_date?: string | null;
  recurrence?: "daily" | "weekly" | "monthly" | null;
  recurrence_end_date?: string | null;
  blocked_by?: number[];
  linked_entity_type?: string | null;
  linked_entity_id?: number | null;
  ai_skill?: string | null;
  ai_params?: Record<string, unknown>;
  category?: TaskCategory;
  notes?: string | null;
}

export interface TaskActivity {
  id: number;
  task_id: number;
  action: string;
  old_value: string | null;
  new_value: string | null;
  performed_by: string | null;
  created_at: string;
}

export interface TaskListItem extends Task {
  blocker_count: number;
  blockers_done: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseBlockedBy(raw: string): number[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((n: unknown) => typeof n === "number") : [];
  } catch {
    return [];
  }
}

/** Compute effective status: if blocked_by has incomplete tasks, status is 'blocked' */
function computeEffectiveStatus(task: Task, allTasks?: Task[]): TaskStatus {
  if (task.status === "done" || task.status === "cancelled") return task.status;
  const blockerIds = parseBlockedBy(task.blocked_by);
  if (blockerIds.length === 0) return task.status;
  if (!allTasks) return task.status; // can't compute without context
  const allBlockersDone = blockerIds.every((id) => {
    const blocker = allTasks.find((t) => t.id === id);
    return blocker && blocker.status === "done";
  });
  return allBlockersDone ? task.status : "blocked";
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function getById(id: number): Promise<Task | undefined> {
  const rows = await query<Task>("SELECT * FROM tasks WHERE id = $1", [id]);
  return rows[0] ?? undefined;
}

export async function getAll(): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks WHERE status != 'cancelled' ORDER BY
      CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      due_date ASC NULLS LAST, created_at DESC`
  );
}

export async function getByDate(date: string): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks
     WHERE status != 'cancelled'
       AND (scheduled_date = $1 OR (scheduled_date IS NULL AND due_date = $1))
     ORDER BY
       CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
       due_time ASC NULLS LAST, created_at ASC`,
    [date]
  );
}

export async function getByDateRange(startDate: string, endDate: string): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks
     WHERE status != 'cancelled'
       AND (
         (scheduled_date >= $1 AND scheduled_date <= $2)
         OR (scheduled_date IS NULL AND due_date >= $1 AND due_date <= $2)
       )
     ORDER BY COALESCE(scheduled_date, due_date) ASC,
       CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`,
    [startDate, endDate]
  );
}

export async function getByStatus(status: TaskStatus): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks WHERE status = $1 ORDER BY
      CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      due_date ASC NULLS LAST`,
    [status]
  );
}

export async function getByAssignee(assignee: TaskAssignee): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks WHERE assigned_to = $1 AND status NOT IN ('done','cancelled')
     ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
     due_date ASC NULLS LAST`,
    [assignee]
  );
}

export async function getByCategory(category: TaskCategory): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks WHERE category = $1 AND status != 'cancelled'
     ORDER BY due_date ASC NULLS LAST, created_at DESC`,
    [category]
  );
}

export async function getByLinkedEntity(entityType: string, entityId: number): Promise<Task[]> {
  return query<Task>(
    `SELECT * FROM tasks WHERE linked_entity_type = $1 AND linked_entity_id = $2
     ORDER BY created_at DESC`,
    [entityType, entityId]
  );
}

/** Get AI-assigned tasks that are ready to execute (pending, not blocked) */
export async function getAiPendingTasks(): Promise<Task[]> {
  const tasks = await query<Task>(
    `SELECT * FROM tasks
     WHERE assigned_to = 'ai' AND status = 'pending' AND ai_skill IS NOT NULL
     ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
     due_date ASC NULLS LAST`
  );
  // Filter out blocked tasks
  const allActive = await query<Task>(
    `SELECT id, status, blocked_by FROM tasks WHERE status NOT IN ('cancelled')`
  );
  return tasks.filter((t) => computeEffectiveStatus(t, allActive as Task[]) !== "blocked");
}

/** Count tasks due today that aren't done */
export async function countDueToday(today: string): Promise<number> {
  const rows = await query<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM tasks
     WHERE status NOT IN ('done','cancelled')
       AND (due_date = $1 OR scheduled_date = $1)`,
    [today]
  );
  return rows[0]?.cnt ?? 0;
}

/** Count overdue tasks */
export async function countOverdue(today: string): Promise<number> {
  const rows = await query<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM tasks
     WHERE status NOT IN ('done','cancelled')
       AND due_date < $1 AND due_date IS NOT NULL`,
    [today]
  );
  return rows[0]?.cnt ?? 0;
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function create(data: TaskCreateData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO tasks (title, description, status, priority, assigned_to, assigned_user_id,
      due_date, due_time, scheduled_date, recurrence, recurrence_end_date, blocked_by,
      linked_entity_type, linked_entity_id, ai_skill, ai_params, category, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      data.title,
      data.description ?? null,
      data.status ?? "pending",
      data.priority ?? "normal",
      data.assigned_to ?? "user",
      data.assigned_user_id ?? null,
      data.due_date ?? null,
      data.due_time ?? null,
      data.scheduled_date ?? null,
      data.recurrence ?? null,
      data.recurrence_end_date ?? null,
      JSON.stringify(data.blocked_by ?? []),
      data.linked_entity_type ?? null,
      data.linked_entity_id ?? null,
      data.ai_skill ?? null,
      JSON.stringify(data.ai_params ?? {}),
      data.category ?? "general",
      data.notes ?? null,
    ]
  );

  await logActivity(result.lastInsertId, "created", null, data.title, "user");
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: TaskUpdateData, performedBy = "user"): Promise<void> {
  const existing = await getById(id);
  if (!existing) return;

  const fields: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  const setField = (col: string, val: unknown) => {
    fields.push(`${col}=$${idx++}`);
    values.push(val);
  };

  if (data.title !== undefined) {
    setField("title", data.title);
  }
  if (data.description !== undefined) {
    setField("description", data.description);
  }
  if (data.status !== undefined && data.status !== existing.status) {
    setField("status", data.status);
    await logActivity(id, "status_changed", existing.status, data.status, performedBy);
    if (data.status === "done") {
      setField("completed_at", new Date().toISOString());
      setField("completed_by", performedBy);
    }
  }
  if (data.priority !== undefined) {
    if (data.priority !== existing.priority) {
      await logActivity(id, "priority_changed", existing.priority, data.priority, performedBy);
    }
    setField("priority", data.priority);
  }
  if (data.assigned_to !== undefined) {
    if (data.assigned_to !== existing.assigned_to) {
      await logActivity(id, "assigned", existing.assigned_to, data.assigned_to, performedBy);
    }
    setField("assigned_to", data.assigned_to);
  }
  if (data.assigned_user_id !== undefined) {
    setField("assigned_user_id", data.assigned_user_id);
  }
  if (data.due_date !== undefined) setField("due_date", data.due_date);
  if (data.due_time !== undefined) setField("due_time", data.due_time);
  if (data.scheduled_date !== undefined) setField("scheduled_date", data.scheduled_date);
  if (data.recurrence !== undefined) setField("recurrence", data.recurrence);
  if (data.recurrence_end_date !== undefined) setField("recurrence_end_date", data.recurrence_end_date);
  if (data.blocked_by !== undefined) {
    setField("blocked_by", JSON.stringify(data.blocked_by));
  }
  if (data.linked_entity_type !== undefined) setField("linked_entity_type", data.linked_entity_type);
  if (data.linked_entity_id !== undefined) setField("linked_entity_id", data.linked_entity_id);
  if (data.ai_skill !== undefined) setField("ai_skill", data.ai_skill);
  if (data.ai_params !== undefined) setField("ai_params", JSON.stringify(data.ai_params));
  if (data.category !== undefined) setField("category", data.category);
  if (data.notes !== undefined) setField("notes", data.notes);

  if (fields.length === 0) return;

  setField("updated_at", new Date().toISOString());
  values.push(id);

  await execute(
    `UPDATE tasks SET ${fields.join(", ")} WHERE id=$${idx}`,
    values
  );

  // Auto-unblock dependents when a task is marked done
  if (data.status === "done") {
    await checkAndUnblockDependents(id);
    // Handle recurrence
    if (existing.recurrence) {
      await createNextRecurrence(existing);
    }
  }
}

export async function markAiResult(id: number, result: string): Promise<void> {
  await execute(
    `UPDATE tasks SET ai_result = $1, ai_executed_at = datetime('now'), updated_at = datetime('now') WHERE id = $2`,
    [result, id]
  );
  await logActivity(id, "ai_executed", null, result.substring(0, 200), "ai");
}

export async function remove(id: number): Promise<void> {
  await update(id, { status: "cancelled" }, "user");
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export async function addDependency(taskId: number, blockerId: number): Promise<void> {
  const task = await getById(taskId);
  if (!task) return;
  const blockers = parseBlockedBy(task.blocked_by);
  if (blockers.includes(blockerId)) return;
  blockers.push(blockerId);
  await execute(
    `UPDATE tasks SET blocked_by = $1, updated_at = datetime('now') WHERE id = $2`,
    [JSON.stringify(blockers), taskId]
  );
  await logActivity(taskId, "dependency_added", null, String(blockerId), "user");
}

export async function removeDependency(taskId: number, blockerId: number): Promise<void> {
  const task = await getById(taskId);
  if (!task) return;
  const blockers = parseBlockedBy(task.blocked_by).filter((id) => id !== blockerId);
  await execute(
    `UPDATE tasks SET blocked_by = $1, updated_at = datetime('now') WHERE id = $2`,
    [JSON.stringify(blockers), taskId]
  );
  await logActivity(taskId, "dependency_removed", String(blockerId), null, "user");
}

/** When a task completes, check if any tasks were waiting on it and unblock them */
async function checkAndUnblockDependents(completedId: number): Promise<void> {
  const allTasks = await query<Task>(
    `SELECT * FROM tasks WHERE status NOT IN ('done','cancelled')`
  );
  for (const task of allTasks) {
    const blockers = parseBlockedBy(task.blocked_by);
    if (!blockers.includes(completedId)) continue;
    // Check if all blockers are now done
    const allDone = blockers.every((bid) => {
      if (bid === completedId) return true;
      const b = allTasks.find((t) => t.id === bid);
      return b && b.status === "done";
    });
    if (allDone && task.status === "blocked") {
      await execute(
        `UPDATE tasks SET status = 'pending', updated_at = datetime('now') WHERE id = $1`,
        [task.id]
      );
      await logActivity(task.id, "dependency_resolved", "blocked", "pending", "system");
    }
  }
}

// ---------------------------------------------------------------------------
// Recurrence
// ---------------------------------------------------------------------------

async function createNextRecurrence(task: Task): Promise<void> {
  if (!task.recurrence) return;

  const baseDate = task.scheduled_date || task.due_date;
  if (!baseDate) return;

  const next = getNextDate(baseDate, task.recurrence);
  if (task.recurrence_end_date && next > task.recurrence_end_date) return;

  await create({
    title: task.title,
    description: task.description,
    priority: task.priority as TaskPriority,
    assigned_to: task.assigned_to as TaskAssignee,
    assigned_user_id: task.assigned_user_id,
    due_date: task.due_date ? getNextDate(task.due_date, task.recurrence) : null,
    due_time: task.due_time,
    scheduled_date: task.scheduled_date ? next : null,
    recurrence: task.recurrence,
    recurrence_end_date: task.recurrence_end_date,
    linked_entity_type: task.linked_entity_type,
    linked_entity_id: task.linked_entity_id,
    ai_skill: task.ai_skill,
    ai_params: JSON.parse(task.ai_params || "{}"),
    category: task.category as TaskCategory,
    notes: task.notes,
  });
}

function getNextDate(dateStr: string, recurrence: string): string {
  const d = new Date(dateStr + "T00:00:00");
  switch (recurrence) {
    case "daily":
      d.setDate(d.getDate() + 1);
      break;
    case "weekly":
      d.setDate(d.getDate() + 7);
      break;
    case "monthly":
      d.setMonth(d.getMonth() + 1);
      break;
  }
  return d.toISOString().split("T")[0];
}

// ---------------------------------------------------------------------------
// Activity Log
// ---------------------------------------------------------------------------

export async function logActivity(
  taskId: number,
  action: string,
  oldValue: string | null,
  newValue: string | null,
  performedBy: string | null
): Promise<void> {
  await execute(
    `INSERT INTO task_activity (task_id, action, old_value, new_value, performed_by)
     VALUES ($1,$2,$3,$4,$5)`,
    [taskId, action, oldValue, newValue, performedBy]
  );
}

export async function getActivityForTask(taskId: number): Promise<TaskActivity[]> {
  return query<TaskActivity>(
    `SELECT * FROM task_activity WHERE task_id = $1 ORDER BY created_at DESC`,
    [taskId]
  );
}

// ---------------------------------------------------------------------------
// Utility exports
// ---------------------------------------------------------------------------

export { parseBlockedBy, computeEffectiveStatus };
