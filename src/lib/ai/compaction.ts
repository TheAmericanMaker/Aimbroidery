/**
 * compaction.ts — Auto-compaction for JSONL session conversations.
 *
 * When a conversation grows beyond the model's context window, compaction
 * summarizes older messages into a compact checkpoint. The summary replaces
 * the discarded messages so the agent retains awareness of what happened
 * without overflowing the context budget.
 *
 * Ported from pi-coding-agent's compaction module, simplified for Aimbroidery
 * (no file-operation tracking, no split-turn prefix summaries).
 *
 * Portions adapted from pi-coding-agent (https://github.com/badlogic/pi-mono)
 * Copyright (c) 2025 Mario Zechner. Licensed under the MIT License; the full
 * license text is reproduced in the NOTICE file.
 */

import type { AgentMessage } from "@mariozechner/pi-agent-core";
import type { Model, Api } from "@mariozechner/pi-ai";
import { completeSimple } from "@mariozechner/pi-ai";
import type {
  SessionEntry,
  SessionMessageEntry,
  CompactionEntry,
} from "./sessionBridge";
import * as sessionBridge from "./sessionBridge";
import { settingsRepo } from "../repositories";
import { debugLog } from "../debugLogger";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface CompactionSettings {
  enabled: boolean;
  /** Tokens reserved for system prompt + response (default 16384) */
  reserveTokens: number;
  /** Tokens to preserve from recent conversation (default 20000) */
  keepRecentTokens: number;
}

export const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  enabled: true,
  reserveTokens: 16384,
  keepRecentTokens: 20000,
};

/**
 * Load compaction settings from the database, falling back to defaults.
 */
export async function loadCompactionSettings(): Promise<CompactionSettings> {
  try {
    const enabled = await settingsRepo.get("ai_compaction_enabled");
    const reserveStr = await settingsRepo.get("ai_compaction_reserve_tokens");
    const keepStr = await settingsRepo.get("ai_compaction_keep_recent");

    return {
      enabled: enabled !== "false",
      reserveTokens: reserveStr ? parseInt(reserveStr, 10) : DEFAULT_COMPACTION_SETTINGS.reserveTokens,
      keepRecentTokens: keepStr ? parseInt(keepStr, 10) : DEFAULT_COMPACTION_SETTINGS.keepRecentTokens,
    };
  } catch {
    return DEFAULT_COMPACTION_SETTINGS;
  }
}

// ---------------------------------------------------------------------------
// Token estimation (chars / 4 heuristic, conservative)
// ---------------------------------------------------------------------------

export function estimateMessageTokens(msg: AgentMessage): number {
  let chars = 0;

  if (typeof msg.content === "string") {
    chars = msg.content.length;
  } else if (Array.isArray(msg.content)) {
    for (const block of msg.content) {
      if ("text" in block && typeof (block as any).text === "string") {
        chars += (block as any).text.length;
      } else if ("thinking" in block && typeof (block as any).thinking === "string") {
        chars += (block as any).thinking.length;
      } else if ("name" in block && "arguments" in block) {
        // Tool call — estimate name + serialized args
        chars += ((block as any).name || "").length;
        chars += JSON.stringify((block as any).arguments || {}).length;
      }
    }
  }

  return Math.ceil(chars / 4);
}

export function estimateContextTokens(messages: AgentMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    total += estimateMessageTokens(msg);
  }
  return total;
}

// ---------------------------------------------------------------------------
// Decision: should we compact?
// ---------------------------------------------------------------------------

/**
 * Returns true if the conversation context is approaching the model's
 * context window and compaction should be triggered.
 */
export function shouldCompact(
  contextTokens: number,
  contextWindow: number,
  settings: CompactionSettings,
): boolean {
  if (!settings.enabled) return false;
  return contextTokens > contextWindow - settings.reserveTokens;
}

// ---------------------------------------------------------------------------
// Cut point — where to split "discard" from "keep"
// ---------------------------------------------------------------------------

export interface CutPointResult {
  /** Index into the entries array — first entry to keep */
  firstKeptIndex: number;
}

/**
 * Walk backwards from the end of entries, accumulating token estimates.
 * Stop when we've accumulated >= keepRecentTokens. The entry at that point
 * becomes the first kept entry.
 *
 * Only cuts at message entries (skips non-message metadata).
 * Never cuts at a tool result (keep tool results with their preceding call).
 */
export function findCutPoint(
  entries: SessionEntry[],
  keepRecentTokens: number,
): CutPointResult {
  let accumulatedTokens = 0;

  // Walk backwards
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "message") continue;

    const tokens = estimateMessageTokens(entry.message);
    accumulatedTokens += tokens;

    if (accumulatedTokens >= keepRecentTokens) {
      // Find the nearest user message at or after this index to cut cleanly
      // at a turn boundary
      for (let j = i; j < entries.length; j++) {
        const ej = entries[j];
        if (ej.type === "message" && ej.message.role === "user") {
          return { firstKeptIndex: j };
        }
      }
      // Fallback: cut at this index
      return { firstKeptIndex: i };
    }
  }

  // Not enough messages to meet keepRecentTokens — keep everything
  return { firstKeptIndex: 0 };
}

// ---------------------------------------------------------------------------
// LLM summarization
// ---------------------------------------------------------------------------

const SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant for an embroidery shop management application. Your task is to read a conversation between a shop owner and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`;

const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue — order IDs, thread colors, design names, customer names, pricing details]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact names, numbers, IDs, and quantities.`;

const UPDATE_SUMMARIZATION_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- PRESERVE exact names, numbers, IDs, and quantities
- If something is no longer relevant, you may remove it

Use this EXACT format:

## Goal
[Preserve existing goals, add new ones if the task expanded]

## Constraints & Preferences
- [Preserve existing, add new ones discovered]

## Progress
### Done
- [x] [Include previously done items AND newly completed items]

### In Progress
- [ ] [Current work — update based on progress]

### Blocked
- [Current blockers — remove if resolved]

## Key Decisions
- **[Decision]**: [Brief rationale] (preserve all previous, add new)

## Next Steps
1. [Update based on current state]

## Critical Context
- [Preserve important context, add new if needed]

Keep each section concise. Preserve exact names, numbers, IDs, and quantities.`;

/**
 * Serialize messages to a text format for the summarizer LLM.
 * We wrap them in tags so the model doesn't try to "continue" the conversation.
 */
function serializeConversation(messages: AgentMessage[]): string {
  const parts: string[] = [];

  for (const msg of messages) {
    if (msg.role === "user") {
      const text = typeof msg.content === "string"
        ? msg.content
        : Array.isArray(msg.content)
          ? msg.content
              .filter((b: any) => b.type === "text")
              .map((b: any) => b.text)
              .join("")
          : "";
      if (text) parts.push(`[User]: ${text}`);
    } else if (msg.role === "assistant") {
      const textParts: string[] = [];
      const toolCalls: string[] = [];

      if (typeof msg.content === "string") {
        textParts.push(msg.content);
      } else if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if ((block as any).type === "text") {
            textParts.push((block as any).text);
          } else if ((block as any).type === "toolCall") {
            const name = (block as any).name || "unknown";
            const args = (block as any).arguments || {};
            const argsStr = Object.entries(args)
              .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
              .join(", ");
            toolCalls.push(`${name}(${argsStr})`);
          }
        }
      }

      if (textParts.length > 0) {
        parts.push(`[Assistant]: ${textParts.join("\n")}`);
      }
      if (toolCalls.length > 0) {
        parts.push(`[Assistant used tools]: ${toolCalls.join("; ")}`);
      }
    }
    // Skip tool results — they're implicit from the assistant's tool calls
  }

  return parts.join("\n\n");
}

/**
 * Generate a summary of the conversation messages up to the cut point.
 * Uses completeSimple to call the LLM with the serialized conversation.
 */
export async function generateSummary(
  messagesToSummarize: AgentMessage[],
  model: Model<Api>,
  apiKey: string,
  previousSummary?: string,
): Promise<string> {
  const maxTokens = Math.floor(0.8 * DEFAULT_COMPACTION_SETTINGS.reserveTokens);

  const conversationText = serializeConversation(messagesToSummarize);

  let promptText = `<conversation>\n${conversationText}\n</conversation>\n\n`;
  if (previousSummary) {
    promptText += `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n`;
    promptText += UPDATE_SUMMARIZATION_PROMPT;
  } else {
    promptText += SUMMARIZATION_PROMPT;
  }

  debugLog.ai("INFO", "Generating compaction summary", {
    messageCount: messagesToSummarize.length,
    conversationChars: conversationText.length,
    hasPreviousSummary: !!previousSummary,
  });

  const response = await completeSimple(
    model,
    {
      systemPrompt: SUMMARIZATION_SYSTEM_PROMPT,
      messages: [{
        role: "user",
        content: [{ type: "text", text: promptText }],
        timestamp: Date.now(),
      }],
    },
    { maxTokens, apiKey },
  );

  if (response.stopReason === "error") {
    throw new Error(`Compaction summarization failed: ${response.errorMessage || "Unknown error"}`);
  }

  const textContent = response.content
    .filter((c: any): c is { type: "text"; text: string } => c.type === "text")
    .map((c: any) => c.text)
    .join("\n");

  debugLog.ai("INFO", "Compaction summary generated", {
    summaryLength: textContent.length,
  });

  return textContent;
}

// ---------------------------------------------------------------------------
// Orchestrator — called after each agent turn
// ---------------------------------------------------------------------------

/**
 * Check whether compaction is needed and perform it if so.
 *
 * Call this after every agent turn when the session manager is active.
 * Returns the new entries array if compaction occurred, or null if not needed.
 */
export async function compactIfNeeded(
  sessionFile: string,
  entries: SessionEntry[],
  model: Model<Api>,
  apiKey: string,
  contextWindow: number,
  settings: CompactionSettings = DEFAULT_COMPACTION_SETTINGS,
): Promise<SessionEntry[] | null> {
  if (!settings.enabled) return null;

  // Build the current message context to check token usage
  const ctx = sessionBridge.buildSessionContext(entries);
  const contextTokens = estimateContextTokens(ctx.messages);

  if (!shouldCompact(contextTokens, contextWindow, settings)) {
    return null;
  }

  debugLog.ai("INFO", "Compaction triggered", {
    contextTokens,
    contextWindow,
    threshold: contextWindow - settings.reserveTokens,
    messageCount: ctx.messages.length,
  });

  // Find the cut point
  const { firstKeptIndex } = findCutPoint(entries, settings.keepRecentTokens);

  if (firstKeptIndex <= 0) {
    debugLog.ai("WARN", "Compaction cut point at start — nothing to compact");
    return null;
  }

  // Gather messages to summarize (everything before the cut point)
  const messagesToSummarize: AgentMessage[] = [];
  for (let i = 0; i < firstKeptIndex; i++) {
    if (entries[i].type === "message") {
      messagesToSummarize.push((entries[i] as SessionMessageEntry).message);
    }
  }

  if (messagesToSummarize.length === 0) {
    return null;
  }

  // Check for a previous compaction to do incremental update
  let previousSummary: string | undefined;
  for (const entry of entries) {
    if (entry.type === "compaction") {
      previousSummary = (entry as CompactionEntry).summary;
    }
  }

  // Generate the summary
  const summary = await generateSummary(
    messagesToSummarize,
    model,
    apiKey,
    previousSummary,
  );

  // Compute tokens before compaction for the entry metadata
  let tokensBefore = 0;
  for (let i = 0; i < firstKeptIndex; i++) {
    if (entries[i].type === "message") {
      tokensBefore += estimateMessageTokens((entries[i] as SessionMessageEntry).message);
    }
  }

  // The first kept entry becomes the parent of the compaction entry
  const firstKeptEntry = entries[firstKeptIndex];
  const compactionParentId = firstKeptIndex > 0
    ? entries[firstKeptIndex - 1].id
    : null;

  // Create the compaction entry
  const compactionEntry: CompactionEntry = {
    type: "compaction",
    id: crypto.randomUUID(),
    parentId: compactionParentId,
    timestamp: new Date().toISOString(),
    summary,
    firstKeptEntryId: firstKeptEntry.id,
    tokensBefore,
  };

  // Append the compaction entry to the session file
  await sessionBridge.appendEntry(sessionFile, compactionEntry);

  // Return the updated entries array
  const updatedEntries = [...entries, compactionEntry];

  debugLog.ai("INFO", "Compaction complete", {
    discardedMessages: messagesToSummarize.length,
    keptEntries: entries.length - firstKeptIndex,
    summaryTokens: Math.ceil(summary.length / 4),
    tokensBefore,
  });

  return updatedEntries;
}
