import { completeSimple } from "@mariozechner/pi-ai";
import type { Model, Api } from "@mariozechner/pi-ai";
import { debugLog } from "../debugLogger";

const EVALUATOR_SYSTEM_PROMPT = `You are a write-action validator for an embroidery shop management system.
Your job is to review a proposed database action and check for problems BEFORE the user sees it.

Check for:
1. Missing required fields (e.g., no customer_id for an order, no quantity)
2. Unreasonable values (e.g., quantity of 0 or negative, extremely high amounts)
3. Internal consistency (e.g., description says "due 04/13" but due_date is "2026-04-12")

IMPORTANT — batch operations:
When the user asks to create items for multiple records (e.g., "build out tasks for these orders"),
the AI will propose SEPARATE actions for each record. Each action should be validated on its own
merits against the referenced data (order, customer, etc.) — NOT compared against a different
action in the batch. If the user said "build out tasks for these" and the prior assistant message
listed 8 orders, then a task for any of those 8 orders is valid.

Do NOT flag an action as a mismatch just because it differs from another action in the same batch.

Respond with a JSON object:
- "valid": true/false
- "issues": string[] (list of problems found, empty if valid)

Be strict but practical. Only flag genuine problems, not stylistic preferences.
Always respond with valid JSON only, no other text.`;

export interface EvaluationResult {
  valid: boolean;
  issues: string[];
}

/**
 * Run a lightweight evaluation of a proposed write action.
 * Uses pi-ai's completeSimple() for the LLM call.
 *
 * Accepts either a Model directly or a legacy provider object (for backward
 * compatibility during migration). If a legacy provider is passed, we resolve
 * the model from settings.
 */
export async function evaluateWriteAction(
  modelOrLegacy: { model: Model<Api> } | Model<Api>,
  userRequest: string,
  actionSummary: string,
  actionDetails: Record<string, unknown>,
  apiKey?: string
): Promise<EvaluationResult> {
  try {
    // Resolve the model — accept Model directly or wrapped in { model }
    let model: Model<Api> | null = null;
    if ("api" in modelOrLegacy) {
      model = modelOrLegacy;
    } else if (modelOrLegacy?.model?.api) {
      model = modelOrLegacy.model;
    }

    if (!model) {
      debugLog.skill("WARN", "No model available for write action evaluation, skipping");
      return { valid: true, issues: [] };
    }

    const prompt = `The user asked: "${userRequest}"

The system proposed this action:
Summary: ${actionSummary}
Details: ${JSON.stringify(actionDetails, null, 2)}

Validate this action. Respond with JSON only: {"valid": true/false, "issues": [...]}`;

    const response = await completeSimple(model, {
      systemPrompt: EVALUATOR_SYSTEM_PROMPT,
      messages: [
        { role: "user", content: prompt, timestamp: Date.now() },
      ],
    }, {
      apiKey,
      maxTokens: 256,
    });

    // Check for error responses (e.g. Ollama not reachable, auth failure)
    if (response.stopReason === "error") {
      debugLog.skill("WARN", "Evaluator LLM returned error, skipping validation", {
        error: response.errorMessage,
        actionSummary,
      });
      return { valid: true, issues: [] };
    }

    // Extract text from the response content blocks
    const responseText = response.content
      .filter((block): block is { type: "text"; text: string } => block.type === "text")
      .map((block) => block.text)
      .join("");

    // Extract JSON from response — model may include extra text around it
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      debugLog.skill("WARN", "Evaluator returned no JSON, skipping validation", {
        response: responseText.slice(0, 200),
        stopReason: response.stopReason,
        contentBlocks: response.content.length,
        actionSummary,
      });
      return { valid: true, issues: [] };
    }

    const parsed = JSON.parse(jsonMatch[0]);

    debugLog.skill("INFO", "Write action evaluation complete", {
      valid: parsed.valid,
      issues: parsed.issues,
      actionSummary,
    });

    return {
      valid: !!parsed.valid,
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
    };
  } catch (err: any) {
    debugLog.skill("WARN", "Write action evaluation failed, skipping validation", {
      error: err?.message,
      actionSummary,
    });
    return { valid: true, issues: [] };
  }
}
