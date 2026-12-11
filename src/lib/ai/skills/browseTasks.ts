import type { SkillDefinition } from "./types";
import { taskRepo } from "../../repositories";

const browseTasks: SkillDefinition = {
  name: "browse_tasks",
  description:
    "List and search tasks in the task planner. Query by task ID (number), date (YYYY-MM-DD), status (pending/in_progress/done/blocked), assignee (user/ai), category, or use 'today', 'overdue', 'this week', or 'all' to see relevant tasks.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Task ID (number), date (YYYY-MM-DD), status, assignee, 'today', 'overdue', 'this week', or 'all'",
      },
    },
    required: ["query"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const q = String(params.query ?? "").trim().toLowerCase();
    if (!q) return "Please provide a query: date, status, 'today', 'overdue', 'this week', or 'all'.";

    const today = new Date().toISOString().split("T")[0];

    // Today
    if (q === "today" || q === "my tasks" || q === "what's on my plate") {
      const tasks = await taskRepo.getByDate(today);
      if (tasks.length === 0) return "No tasks scheduled for today.";
      return `Tasks for today (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // Overdue
    if (q === "overdue" || q === "late" || q === "past due") {
      const all = await taskRepo.getAll();
      const overdue = all.filter(
        (t) => t.due_date && t.due_date < today && t.status !== "done" && t.status !== "cancelled"
      );
      if (overdue.length === 0) return "No overdue tasks.";
      return `Overdue tasks (${overdue.length}):\n` + formatTaskList(overdue);
    }

    // This week
    if (q === "this week" || q === "week") {
      const start = new Date();
      start.setDate(start.getDate() - start.getDay());
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      const tasks = await taskRepo.getByDateRange(
        start.toISOString().split("T")[0],
        end.toISOString().split("T")[0]
      );
      if (tasks.length === 0) return "No tasks scheduled this week.";
      return `Tasks this week (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // All
    if (q === "all" || q === "everything") {
      const tasks = await taskRepo.getAll();
      if (tasks.length === 0) return "No active tasks in the planner.";
      return `All active tasks (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // By status
    const statuses = ["pending", "in_progress", "done", "blocked", "cancelled"] as const;
    if (statuses.includes(q as any)) {
      const tasks = await taskRepo.getByStatus(q as any);
      if (tasks.length === 0) return `No tasks with status "${q}".`;
      return `Tasks with status "${q}" (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // By assignee
    if (q === "ai" || q === "ai tasks" || q === "assigned to ai") {
      const tasks = await taskRepo.getByAssignee("ai");
      if (tasks.length === 0) return "No active AI-assigned tasks.";
      return `AI-assigned tasks (${tasks.length}):\n` + formatTaskList(tasks);
    }
    if (q === "user" || q === "my tasks" || q === "mine") {
      const tasks = await taskRepo.getByAssignee("user");
      if (tasks.length === 0) return "No active tasks assigned to you.";
      return `Your tasks (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // By ID (numeric)
    if (/^\d+$/.test(q)) {
      const task = await taskRepo.getById(Number(q));
      if (!task) return `No task found with ID ${q}.`;
      let detail = `Task #${task.id}: ${task.title}\n`;
      detail += `  Status: ${task.status}\n`;
      detail += `  Priority: ${task.priority}\n`;
      if (task.description) detail += `  Description: ${task.description}\n`;
      if (task.category !== "general") detail += `  Category: ${task.category}\n`;
      if (task.due_date) detail += `  Due: ${task.due_date}${task.due_time ? ` at ${task.due_time}` : ""}\n`;
      if (task.scheduled_date) detail += `  Scheduled: ${task.scheduled_date}\n`;
      if (task.assigned_to) detail += `  Assigned to: ${task.assigned_to}\n`;
      if (task.notes) detail += `  Notes: ${task.notes}\n`;
      if (task.ai_skill) detail += `  AI skill: ${task.ai_skill}\n`;
      if (task.ai_result) detail += `  AI result: ${task.ai_result}\n`;
      if (task.linked_entity_type) detail += `  Linked: ${task.linked_entity_type} #${task.linked_entity_id}\n`;
      if (task.recurrence) detail += `  Recurrence: ${task.recurrence}\n`;
      return detail;
    }

    // By date (YYYY-MM-DD)
    if (/^\d{4}-\d{2}-\d{2}$/.test(q)) {
      const tasks = await taskRepo.getByDate(q);
      if (tasks.length === 0) return `No tasks for ${q}.`;
      return `Tasks for ${q} (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // By category
    const categories = ["general", "production", "follow_up", "restock", "billing", "prospecting", "admin"];
    if (categories.includes(q)) {
      const tasks = await taskRepo.getByCategory(q as any);
      if (tasks.length === 0) return `No tasks in category "${q}".`;
      return `${q} tasks (${tasks.length}):\n` + formatTaskList(tasks);
    }

    // Waiting for approval
    if (q === "waiting" || q === "approval" || q === "waiting for approval") {
      const all = await taskRepo.getAll();
      const waiting = all.filter(
        (t) => t.assigned_to === "ai" && t.status === "in_progress" && !t.ai_result
      );
      if (waiting.length === 0) return "No AI tasks waiting for approval.";
      return `AI tasks waiting for approval (${waiting.length}):\n` + formatTaskList(waiting);
    }

    return `I didn't understand the query "${q}". Try: today, overdue, this week, all, a date (YYYY-MM-DD), a status, or a category name.`;
  },
};

function formatTaskList(tasks: import("../../repositories/taskRepository").Task[]): string {
  return tasks
    .map((t) => {
      let line = `- [${t.status}] ${t.title}`;
      if (t.priority !== "normal") line += ` (${t.priority})`;
      if (t.due_date) line += ` — due ${t.due_date}`;
      if (t.due_time) line += ` at ${t.due_time}`;
      if (t.assigned_to === "ai") line += ` [AI]`;
      if (t.category !== "general") line += ` [${t.category}]`;
      if (t.linked_entity_type) line += ` (linked: ${t.linked_entity_type} #${t.linked_entity_id})`;
      line += ` (ID: ${t.id})`;
      return line;
    })
    .join("\n");
}

export default browseTasks;
