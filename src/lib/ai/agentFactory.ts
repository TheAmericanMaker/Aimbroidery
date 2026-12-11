/**
 * agentFactory.ts — Central integration point for pi-ai + pi-agent-core.
 *
 * Replaces the hand-rolled provider constructors (index.ts) and the tool
 * orchestration loop (toolLoop.ts) with a single factory that produces a
 * configured Agent instance.
 */

import { Agent } from "@mariozechner/pi-agent-core";
import type {
  AgentMessage,
  BeforeToolCallContext,
  BeforeToolCallResult,
  StreamFn,
} from "@mariozechner/pi-agent-core";
import { streamSimple } from "@mariozechner/pi-ai";
import type { Model, Api } from "@mariozechner/pi-ai";

import { settingsRepo } from "../repositories";
import { getToken } from "../cloudAuthClient";
import { getHostedAiEndpoint } from "../hostedServiceConfig";
import { normalizeProviderType } from "./providerSettings";
import { loadAIProviderConfig, resolveProviderFromConfig } from "./providerConfig";
import { HOSTED_SERVICES_ENABLED } from "../featureFlags";
export type { ProviderType } from "./providerSettings";
import type { UserRole } from "../permissions";
import type { PendingAction } from "./skills/types";
import {
  registerAllSkills,
  getAvailableSkills,
  buildSkillAction,
  getSkillByName,
} from "./skills";
import { loadSkillsAsAgentTools } from "./toolAdapter";
import { evaluateWriteAction } from "./evaluator";
import { buildToolAwareContext } from "./context";
import { routeSkills } from "./skillRouter";
import { estimateTokens } from "./retry";
import { debugLog } from "../debugLogger";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type QualityPreference = "fast" | "balanced" | "powerful";

export interface BBAgentOptions {
  /** System prompt (from context.ts builders) */
  systemPrompt: string;
  /** Whether the agent has access to the local database */
  dbAccessEnabled: boolean;
  /** Current user's RBAC role */
  userRole?: UserRole;
  /** Called when a write skill is intercepted and needs user confirmation */
  onPendingAction?: (action: PendingAction) => void;
  /** Restore a previous conversation */
  existingMessages?: AgentMessage[];
  /**
   * The user's first message, used for tool subsetting.
   * When provided, only skills relevant to this message are loaded,
   * cutting input tokens roughly in half. When omitted, all skills load.
   */
  userMessage?: string;
}

// ---------------------------------------------------------------------------
// Provider resolution
// ---------------------------------------------------------------------------

export interface ResolvedModelSettings {
  model: Model<Api>;
  temperature?: number;
  maxResponseTokens?: number;
}

/**
 * Read AI settings from the DB and construct a pi-ai Model instance.
 * Returns null if no provider is configured or its key/endpoint is missing.
 * Bring-your-own providers resolve through providerConfig.ts; the optional
 * hosted service is handled here because it authenticates with the cloud
 * account token rather than a stored API key.
 */
export async function resolveModel(): Promise<Model<Api> | null> {
  const resolved = await resolveModelWithSettings();
  return resolved?.model ?? null;
}

export async function resolveModelWithSettings(): Promise<ResolvedModelSettings | null> {
  const providerType = normalizeProviderType(await settingsRepo.get("ai_provider"));
  if (!providerType) return null;

  const tempStr = await settingsRepo.get("ai_temperature");
  const temperature = tempStr ? parseFloat(tempStr) : undefined;

  const maxTokensStr = await settingsRepo.get("ai_max_tokens");
  const maxResponseTokens = maxTokensStr ? parseInt(maxTokensStr, 10) : undefined;

  let model: Model<Api> | null = null;

  switch (providerType) {
    case "hosted": {
      if (!HOSTED_SERVICES_ENABLED) return null;
      const cloudToken = await getToken();
      if (!cloudToken) return null;
      const quality =
        ((await settingsRepo.get("ai_hosted_quality")) as QualityPreference) ||
        "balanced";
      const endpoint = await getHostedAiEndpoint();
      if (!endpoint) return null;

      model = {
        id: `bobbinboss-${quality}`,
        name: `Aimbroidery (${quality})`,
        api: "anthropic-messages",
        provider: "anthropic",
        baseUrl: endpoint,
        reasoning: quality === "powerful",
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 4096,
        headers: { "X-BB-Quality": quality },
      } satisfies Model<"anthropic-messages">;
      break;
    }

    default: {
      const result = resolveProviderFromConfig(await loadAIProviderConfig());
      if (!result.ok) return null;
      model = result.resolved.model;
    }
  }

  if (!model) return null;
  return { model, temperature, maxResponseTokens };
}

/**
 * Resolve the API key for the current provider.
 * Called dynamically by the Agent before each LLM request.
 */
async function resolveApiKey(_provider: string): Promise<string | undefined> {
  const providerType = normalizeProviderType(await settingsRepo.get("ai_provider"));

  if (providerType === "hosted") return (await getToken()) || undefined;
  if (!providerType) return undefined;

  const result = resolveProviderFromConfig(await loadAIProviderConfig());
  return result.ok ? result.resolved.apiKey : undefined;
}

// ---------------------------------------------------------------------------
// Context transform (token budget management)
// ---------------------------------------------------------------------------

// Reserves subtracted from the model's contextWindow to compute the usable
// conversation token budget.  The model carries the real context window size
// (128K, 200K, etc.) so we no longer need a static cap.
const SYSTEM_PROMPT_RESERVE = 2000;
const RESPONSE_RESERVE = 8192;

/**
 * Create a transformContext function bound to the resolved model's context
 * window.  Replaces the old static 100K cap with a dynamic budget.
 */
function makeTransformContext(contextWindow: number) {
  const tokenBudget = contextWindow - SYSTEM_PROMPT_RESERVE - RESPONSE_RESERVE;

  return async function transformContext(messages: AgentMessage[]): Promise<AgentMessage[]> {
    let totalTokens = 0;
    for (const msg of messages) {
      totalTokens += 4 + estimateAgentMessageTokens(msg);
    }

    if (totalTokens <= tokenBudget || messages.length <= 2) {
      return messages;
    }

    const first = messages[0];
    const rest = messages.slice(1);
    const truncated: AgentMessage[] = [first];
    let usedTokens = 4 + estimateAgentMessageTokens(first);

    // Walk backwards keeping recent messages
    const toAdd: AgentMessage[] = [];
    for (let i = rest.length - 1; i >= 0; i--) {
      const msgTokens = 4 + estimateAgentMessageTokens(rest[i]);
      if (usedTokens + msgTokens > tokenBudget) break;
      usedTokens += msgTokens;
      toAdd.unshift(rest[i]);
    }

    if (toAdd.length < rest.length) {
      debugLog.ai("INFO", `Truncated ${rest.length - toAdd.length} older messages to fit context window`, {
        originalMessages: messages.length,
        keptMessages: toAdd.length + 1,
        estimatedTokens: usedTokens,
        budget: tokenBudget,
        contextWindow,
      });
    }

    truncated.push(...toAdd);
    return truncated;
  };
}

function estimateAgentMessageTokens(msg: AgentMessage): number {
  if (typeof msg.content === "string") {
    return estimateTokens(msg.content);
  }
  // Content is an array of content blocks
  if (Array.isArray(msg.content)) {
    let tokens = 0;
    for (const block of msg.content) {
      if ("text" in block && typeof block.text === "string") {
        tokens += estimateTokens(block.text);
      } else if ("thinking" in block && typeof block.thinking === "string") {
        tokens += estimateTokens(block.thinking);
      }
    }
    return tokens;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Agent factory
// ---------------------------------------------------------------------------

/**
 * Create a fully configured Agent instance for Aimbroidery.
 *
 * This replaces both `getProvider()` (index.ts) and `chatWithSkills()` (toolLoop.ts).
 * The returned Agent handles:
 * - Provider resolution and API key management
 * - Tool registration with RBAC filtering
 * - Write skill interception via beforeToolCall
 * - Token budget management via transformContext
 * - Streaming and event emission
 */
export async function createBBAgent(
  options: BBAgentOptions
): Promise<Agent | null> {
  const resolved = await resolveModelWithSettings();
  if (!resolved) return null;

  const { model, temperature, maxResponseTokens } = resolved;

  // Register and load skills as AgentTools, optionally filtered by user message
  registerAllSkills();
  let availableSkills = getAvailableSkills(options.dbAccessEnabled, options.userRole);

  // Apply skill routing when a user message is available
  if (options.userMessage && availableSkills.length > 0) {
    availableSkills = routeSkills(options.userMessage, availableSkills);
  }

  const tools = options.dbAccessEnabled
    ? loadSkillsAsAgentTools(options.dbAccessEnabled, options.userRole, availableSkills)
    : [];

  // Augment system prompt with tool-awareness if skills are available
  let systemPrompt = options.systemPrompt;
  if (tools.length > 0) {
    systemPrompt = buildToolAwareContext(systemPrompt, availableSkills);
  }

  debugLog.ai("INFO", "Creating BB Agent", {
    provider: model.provider,
    model: model.id,
    toolCount: tools.length,
    totalSkills: getAvailableSkills(options.dbAccessEnabled, options.userRole).length,
    dbAccess: options.dbAccessEnabled,
    temperature,
    maxResponseTokens,
    routed: !!options.userMessage,
  });

  // Wrap streamSimple to inject user-configured temperature and max tokens.
  // These settings are stored in the DB but pi-agent-core's Agent doesn't
  // have first-class fields for them — they flow through StreamOptions.
  const wrappedStreamFn: StreamFn = (m, context, opts) => {
    return streamSimple(m, context, {
      ...opts,
      ...(temperature !== undefined ? { temperature } : {}),
      ...(maxResponseTokens !== undefined ? { maxTokens: maxResponseTokens } : {}),
    });
  };

  const agent = new Agent({
    initialState: {
      systemPrompt,
      model,
      tools,
      thinkingLevel: "off",
      messages: options.existingMessages ?? [],
    },
    streamFn: wrappedStreamFn,
    getApiKey: resolveApiKey,
    transformContext: makeTransformContext(model.contextWindow),

    // Write confirmation interception
    beforeToolCall: async (
      ctx: BeforeToolCallContext,
      _signal?: AbortSignal
    ): Promise<BeforeToolCallResult | undefined> => {
      const skill = getSkillByName(ctx.toolCall.name);
      if (!skill?.requiresConfirmation || !skill.buildAction) {
        return undefined; // Allow read skills to execute normally
      }

      debugLog.skill("INFO", `Write skill intercepted: ${ctx.toolCall.name}`, {
        skillName: ctx.toolCall.name,
        args: ctx.args,
      });

      try {
        // Build the action preview payload
        const actionPayload = await buildSkillAction(
          ctx.toolCall.name,
          ctx.args as Record<string, unknown>
        );
        if (!actionPayload) {
          return undefined; // No action to confirm, let it through
        }

        // Run lightweight evaluation — include conversation context so the
        // evaluator understands short replies like "1", "yes", "yeah begin"
        const conversationContext = buildEvaluatorContext(ctx.context.messages);
        const evaluation = await evaluateWriteActionWithModel(
          model,
          conversationContext,
          actionPayload.summary,
          actionPayload.details
        );

        if (!evaluation.valid && evaluation.issues.length > 0) {
          actionPayload.displayFields.push({
            label: "Warning",
            value: evaluation.issues.join("; "),
          });
          debugLog.skill("WARN", "Write action evaluation flagged issues", {
            skillName: ctx.toolCall.name,
            issues: evaluation.issues,
          });
        }

        // Emit the pending action to the UI
        const pendingAction: PendingAction = {
          skillName: ctx.toolCall.name,
          payload: actionPayload,
          toolCallId: ctx.toolCall.id,
        };
        options.onPendingAction?.(pendingAction);

        debugLog.skill("INFO", `Pending action queued: ${ctx.toolCall.name}`, {
          skillName: ctx.toolCall.name,
          summary: actionPayload.summary,
        });

        // Block the tool call — the agent will see this as a tool error
        // and generate an explanation for the user
        return {
          block: true,
          reason:
            `[CONFIRMATION_REQUIRED] I've prepared the following action for your confirmation: ${actionPayload.summary}. ` +
            `The user must review and confirm this action before it executes. ` +
            `Explain what you're about to do and ask the user to confirm or cancel.`,
        };
      } catch (err: any) {
        debugLog.skill("ERROR", `beforeToolCall error for ${ctx.toolCall.name}`, {
          error: err?.message,
        });
        return {
          block: true,
          reason: `Error preparing action: ${err?.message || "Unknown error"}. Please check the parameters and try again.`,
        };
      }
    },
  });

  return agent;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a conversation context string for the evaluator.
 *
 * Always include the assistant's prior response when available.  User messages
 * frequently contain pronouns or back-references ("build out tasks for these",
 * "yes do it", "1") that are impossible to evaluate without seeing what the
 * assistant said.  The assistant text is truncated to 800 chars to keep the
 * evaluator prompt manageable.
 */
function buildEvaluatorContext(messages: AgentMessage[]): string {
  let lastUserText = "";
  let lastAssistantText = "";

  // Walk backwards to find the most recent user message
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === "user" && !lastUserText) {
      lastUserText = extractMessageText(msg);
    } else if (msg.role === "assistant" && lastUserText && !lastAssistantText) {
      lastAssistantText = extractMessageText(msg);
      break;
    }
  }

  // Always include the assistant's prior response when available so the
  // evaluator can resolve pronouns and back-references like "these", "that",
  // "yes", etc.
  if (lastAssistantText) {
    const trimmedAssistant =
      lastAssistantText.length > 800
        ? lastAssistantText.slice(0, 800) + "..."
        : lastAssistantText;
    return `[Assistant's prior message]: ${trimmedAssistant}\n[User's reply]: ${lastUserText}`;
  }

  return lastUserText;
}

/** Extract plain text from an AgentMessage's content (string or content blocks). */
function extractMessageText(msg: AgentMessage): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("\n");
  }
  return "";
}

/**
 * Evaluate a write action using pi-ai's complete() instead of the old provider.chat().
 * This replaces the dependency on AIProviderWithTools in the evaluator.
 */
async function evaluateWriteActionWithModel(
  model: Model<Api>,
  userRequest: string,
  actionSummary: string,
  actionDetails: Record<string, unknown>
): Promise<{ valid: boolean; issues: string[] }> {
  const apiKey = await resolveApiKey(model.provider);
  return evaluateWriteAction(
    model,
    userRequest,
    actionSummary,
    actionDetails,
    apiKey
  );
}

// ---------------------------------------------------------------------------
// Re-exports for convenience
// ---------------------------------------------------------------------------

export { resolveApiKey };
