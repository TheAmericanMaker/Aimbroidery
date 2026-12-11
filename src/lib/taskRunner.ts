/**
 * AI Background Task Runner
 *
 * Processes AI-assigned tasks from the task planner on a configurable interval.
 * - Picks up unblocked tasks assigned to "ai" with a skill name
 * - Read-only skills: executes automatically, stores result
 * - Write skills: builds confirmation preview, marks as in_progress (user must approve in UI)
 * - Runs within the existing React app — no separate process needed
 */

import { taskRepo, settingsRepo } from "./repositories";
import { getSkillByName } from "./ai/skills";
import { debugLog } from "./debugLogger";

let intervalId: ReturnType<typeof setInterval> | null = null;
let running = false;

const DEFAULT_INTERVAL_MINUTES = 5;
const MAX_TASKS_PER_CYCLE = 3;

/**
 * Start the background task runner. Safe to call multiple times — no-ops if already running.
 */
export async function startTaskRunner(): Promise<void> {
  if (intervalId) return;

  const enabled = await settingsRepo.get("task_ai_runner_enabled");
  if (enabled === "false") {
    debugLog.system("INFO", "Task runner: disabled in settings, not starting");
    return;
  }

  const intervalStr = await settingsRepo.get("task_ai_runner_interval");
  const minutes = parseInt(intervalStr || String(DEFAULT_INTERVAL_MINUTES), 10) || DEFAULT_INTERVAL_MINUTES;

  debugLog.system("INFO", `Task runner: starting (every ${minutes} minutes)`);

  // Run once immediately, then on interval
  processAiTasks().catch((err) => debugLog.system("INFO", `Task runner error: ${err}`));

  intervalId = setInterval(() => {
    processAiTasks().catch((err) => debugLog.system("INFO", `Task runner error: ${err}`));
  }, minutes * 60 * 1000);
}

/**
 * Stop the background task runner.
 */
export function stopTaskRunner(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
    debugLog.system("INFO", "Task runner: stopped");
  }
}

/**
 * Process pending AI tasks. Called by the interval or manually.
 */
async function processAiTasks(): Promise<void> {
  if (running) return; // prevent overlapping runs
  running = true;

  try {
    const tasks = await taskRepo.getAiPendingTasks();
    if (tasks.length === 0) return;

    debugLog.ai("INFO", `Task runner: found ${tasks.length} pending AI task(s)`);

    for (const task of tasks.slice(0, MAX_TASKS_PER_CYCLE)) {
      try {
        await processOneTask(task);
      } catch (err) {
        debugLog.ai("INFO", `Task runner: failed to process task #${task.id}: ${err}`);
        await taskRepo.logActivity(task.id, "ai_error", null, String(err), "ai");
      }
    }
  } finally {
    running = false;
  }
}

async function processOneTask(task: import("./repositories/taskRepository").Task): Promise<void> {
  if (!task.ai_skill) return;

  const skill = getSkillByName(task.ai_skill);
  if (!skill) {
    debugLog.ai("INFO", `Task runner: unknown skill "${task.ai_skill}" for task #${task.id}`);
    await taskRepo.markAiResult(task.id, `Error: Unknown skill "${task.ai_skill}"`);
    await taskRepo.update(task.id, { status: "done" }, "ai");
    return;
  }

  debugLog.ai("INFO", `Task runner: executing skill "${task.ai_skill}" for task "${task.title}" (#${task.id})`);

  // Mark as in_progress
  await taskRepo.update(task.id, { status: "in_progress" }, "ai");

  const params = JSON.parse(task.ai_params || "{}");

  if (skill.requiresConfirmation) {
    // Write skill — build the preview but don't execute. User must approve.
    try {
      const payload = await skill.buildAction!(params);
      await taskRepo.markAiResult(
        task.id,
        `Needs approval: ${payload.summary}\n\nDetails: ${JSON.stringify(payload.displayFields, null, 2)}`
      );
      debugLog.ai("INFO", `Task runner: task #${task.id} needs approval for "${payload.summary}"`);
      // Task stays in_progress — user sees it in the planner and can approve via AI chat
    } catch (err) {
      await taskRepo.markAiResult(task.id, `Error building action: ${err}`);
      await taskRepo.update(task.id, { status: "pending" }, "ai");
    }
  } else {
    // Read-only skill — execute directly
    try {
      const result = await skill.execute(params);
      await taskRepo.markAiResult(task.id, result);
      await taskRepo.update(task.id, { status: "done" }, "ai");
      debugLog.ai("INFO", `Task runner: task #${task.id} completed — ${result.substring(0, 100)}`);
    } catch (err) {
      await taskRepo.markAiResult(task.id, `Error: ${err}`);
      await taskRepo.update(task.id, { status: "pending" }, "ai");
    }
  }
}

export { processAiTasks };
