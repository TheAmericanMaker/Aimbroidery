import type { SkillDefinition, WriteActionPayload } from "./types";
import { taskRepo } from "../../repositories";

const createTask: SkillDefinition = {
  name: "create_task",
  description:
    "Create a new task in the task planner. Requires a title. IMPORTANT: Always set due_date when the user mentions any time frame ('today', 'tomorrow', 'this week', etc.) — use the current date from the system prompt. Format: YYYY-MM-DD. Optionally set priority (low/normal/high/urgent), category (general/production/follow_up/restock/billing/prospecting/admin), due_time (HH:MM), scheduled_date, assigned_to (user/ai), and notes.",
  parameters: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Title of the task",
      },
      description: {
        type: "string",
        description: "Detailed description (optional)",
      },
      priority: {
        type: "string",
        description: "Priority level",
        enum: ["low", "normal", "high", "urgent"],
      },
      category: {
        type: "string",
        description: "Task category",
        enum: ["general", "production", "follow_up", "restock", "billing", "prospecting", "admin"],
      },
      due_date: {
        type: "string",
        description: "Due date in YYYY-MM-DD format",
      },
      due_time: {
        type: "string",
        description: "Due time in HH:MM format (optional)",
      },
      scheduled_date: {
        type: "string",
        description: "Scheduled work date in YYYY-MM-DD (defaults to due_date)",
      },
      assigned_to: {
        type: "string",
        description: "Who should do this: user or ai",
        enum: ["user", "ai"],
      },
      notes: {
        type: "string",
        description: "Additional notes (optional)",
      },
      linked_entity_type: {
        type: "string",
        description: "Type of linked entity (order, customer, design, invoice, prospect)",
        enum: ["order", "customer", "design", "invoice", "prospect"],
      },
      linked_entity_id: {
        type: "number",
        description: "ID of the linked entity",
      },
    },
    required: ["title"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const title = String(params.title ?? "").trim();
    if (!title) throw new Error("A task title is required.");

    const priority = String(params.priority ?? "normal");
    const category = String(params.category ?? "general");
    // Default to today if no due date provided — tasks without dates don't show on the daily planner
    const todayISO = new Date().toISOString().slice(0, 10);
    const dueDate = params.due_date ? String(params.due_date) : todayISO;
    const dueTime = params.due_time ? String(params.due_time) : null;
    const scheduledDate = params.scheduled_date ? String(params.scheduled_date) : dueDate;
    const assignedTo = String(params.assigned_to ?? "user");

    const displayFields: { label: string; value: string }[] = [
      { label: "Title", value: title },
      { label: "Priority", value: priority },
      { label: "Category", value: category },
      { label: "Assigned To", value: assignedTo === "ai" ? "AI Assistant" : "You" },
    ];
    if (dueDate) displayFields.push({ label: "Due", value: `${dueDate}${dueTime ? ` at ${dueTime}` : ""}` });
    if (params.linked_entity_type) {
      displayFields.push({ label: "Linked To", value: `${params.linked_entity_type} #${params.linked_entity_id}` });
    }

    return {
      skillName: "create_task",
      actionType: "create_task",
      summary: `Create task: "${title}"${dueDate ? ` due ${dueDate}` : ""}`,
      details: {
        title,
        description: params.description ?? null,
        priority,
        category,
        due_date: dueDate,
        due_time: dueTime,
        scheduled_date: scheduledDate,
        assigned_to: assignedTo,
        notes: params.notes ?? null,
        linked_entity_type: params.linked_entity_type ?? null,
        linked_entity_id: params.linked_entity_id ?? null,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload) {
    const d = payload.details;
    const result = await taskRepo.create({
      title: String(d.title),
      description: d.description as string | null,
      priority: d.priority as any,
      category: d.category as any,
      due_date: d.due_date as string | null,
      due_time: d.due_time as string | null,
      scheduled_date: d.scheduled_date as string | null,
      assigned_to: d.assigned_to as any,
      notes: d.notes as string | null,
      linked_entity_type: d.linked_entity_type as string | null,
      linked_entity_id: d.linked_entity_id as number | null,
    });
    return `Task "${d.title}" created (ID: ${result.lastInsertId}).`;
  },
};

export default createTask;
