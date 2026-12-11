import type { SkillDefinition, WriteActionPayload } from "./types";
import { taskRepo } from "../../repositories";

const updateTask: SkillDefinition = {
  name: "update_task",
  description:
    "Update an existing task. Requires the task ID. Can change status (pending/in_progress/done/cancelled/blocked), priority, category, assignment, dates, or add notes. Use browse_tasks first to find the task ID.",
  parameters: {
    type: "object",
    properties: {
      task_id: {
        type: "number",
        description: "The task ID to update",
      },
      status: {
        type: "string",
        description: "New status",
        enum: ["pending", "in_progress", "done", "cancelled", "blocked"],
      },
      priority: {
        type: "string",
        description: "New priority",
        enum: ["low", "normal", "high", "urgent"],
      },
      category: {
        type: "string",
        description: "New category",
        enum: ["general", "production", "follow_up", "restock", "billing", "prospecting", "admin"],
      },
      assigned_to: {
        type: "string",
        description: "Reassign to user or ai",
        enum: ["user", "ai"],
      },
      due_date: {
        type: "string",
        description: "New due date (YYYY-MM-DD)",
      },
      scheduled_date: {
        type: "string",
        description: "New scheduled date (YYYY-MM-DD)",
      },
      notes: {
        type: "string",
        description: "Add or replace notes",
      },
      title: {
        type: "string",
        description: "New title",
      },
    },
    required: ["task_id"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const taskId = Number(params.task_id);
    if (!taskId || isNaN(taskId)) throw new Error("A valid task_id is required.");

    const task = await taskRepo.getById(taskId);
    if (!task) throw new Error(`Task #${taskId} not found.`);

    const changes: string[] = [];
    const displayFields: { label: string; value: string }[] = [
      { label: "Task", value: `${task.title} (ID: ${task.id})` },
    ];

    if (params.status && params.status !== task.status) {
      changes.push(`status: ${task.status} → ${params.status}`);
      displayFields.push({ label: "Status", value: `${task.status} → ${params.status}` });
    }
    if (params.priority && params.priority !== task.priority) {
      changes.push(`priority: ${task.priority} → ${params.priority}`);
      displayFields.push({ label: "Priority", value: `${task.priority} → ${params.priority}` });
    }
    if (params.assigned_to && params.assigned_to !== task.assigned_to) {
      changes.push(`assigned: ${task.assigned_to} → ${params.assigned_to}`);
      displayFields.push({ label: "Assigned To", value: `${task.assigned_to} → ${params.assigned_to}` });
    }
    if (params.category && params.category !== task.category) {
      changes.push(`category: ${task.category} → ${params.category}`);
    }
    if (params.due_date && params.due_date !== task.due_date) {
      changes.push(`due: ${task.due_date || "none"} → ${params.due_date}`);
      displayFields.push({ label: "Due Date", value: `${task.due_date || "none"} → ${params.due_date}` });
    }
    if (params.title && params.title !== task.title) {
      changes.push(`title: "${task.title}" → "${params.title}"`);
    }
    if (params.notes) {
      changes.push("notes updated");
    }

    if (changes.length === 0) throw new Error("No changes specified.");

    return {
      skillName: "update_task",
      actionType: "update_task",
      summary: `Update task "${task.title}": ${changes.join(", ")}`,
      details: {
        task_id: taskId,
        ...params,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload) {
    const d = payload.details;
    const taskId = Number(d.task_id);
    const updates: any = {};
    if (d.status) updates.status = d.status;
    if (d.priority) updates.priority = d.priority;
    if (d.category) updates.category = d.category;
    if (d.assigned_to) updates.assigned_to = d.assigned_to;
    if (d.due_date) updates.due_date = d.due_date;
    if (d.scheduled_date) updates.scheduled_date = d.scheduled_date;
    if (d.notes) updates.notes = d.notes;
    if (d.title) updates.title = d.title;

    await taskRepo.update(taskId, updates);
    const task = await taskRepo.getById(taskId);
    return `Task "${task?.title || taskId}" updated successfully.`;
  },
};

export default updateTask;
