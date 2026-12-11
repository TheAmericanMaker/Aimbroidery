/**
 * sessionMigration.ts — One-time migration from SQL conversations to JSONL sessions.
 *
 * Run on first launch after the update. Converts existing ai_conversations and
 * ai_messages rows into JSONL session files while leaving the SQL tables intact
 * for rollback safety.
 */

import { query, execute } from "../database";
import { sessionIndexRepo } from "../repositories";
import * as sessionBridge from "./sessionBridge";
import { debugLog } from "../debugLogger";

interface MigrationConversation {
  id: number;
  entity_type: string | null;
  entity_id: number | null;
  title: string;
  user_id: number | null;
  created_at: string;
  updated_at: string;
  migrated_at: string | null;
}

interface MigrationMessage {
  id: number;
  conversation_id: number;
  role: "user" | "assistant" | "system";
  content: string;
  model: string | null;
  created_at: string;
}

/**
 * Migrate all un-migrated SQL conversations to JSONL session files.
 * Returns the count of migrated conversations.
 */
export async function migrateConversationsToSessions(): Promise<number> {
  // Find conversations that haven't been migrated yet
  const conversations = await query<MigrationConversation>(
    "SELECT * FROM ai_conversations WHERE migrated_at IS NULL ORDER BY created_at ASC",
    []
  );

  if (conversations.length === 0) {
    debugLog.ai("INFO", "No conversations to migrate");
    return 0;
  }

  debugLog.ai("INFO", `Migrating ${conversations.length} conversations to JSONL sessions`);
  let migrated = 0;

  for (const conv of conversations) {
    try {
      // Load messages for this conversation
      const messages = await query<MigrationMessage>(
        "SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC",
        [conv.id]
      );

      if (messages.length === 0) {
        // Mark empty conversations as migrated and skip
        await execute(
          "UPDATE ai_conversations SET migrated_at = datetime('now') WHERE id = $1",
          [conv.id]
        );
        continue;
      }

      // Convert to JSONL session
      const { sessionId, sessionFile } = await sessionBridge.migrateConversation(
        conv.entity_type,
        conv.entity_id,
        messages.map((m) => ({
          role: m.role,
          content: m.content,
          model: m.model,
          created_at: m.created_at,
        })),
        conv.title
      );

      // Index the session
      const userMessageCount = messages.filter((m) => m.role !== "system").length;
      const lastModel = [...messages].reverse().find((m) => m.model)?.model ?? null;

      await sessionIndexRepo.upsertSessionIndex({
        session_id: sessionId,
        session_file: sessionFile,
        entity_type: conv.entity_type,
        entity_id: conv.entity_id,
        title: conv.title,
        user_id: conv.user_id,
        message_count: userMessageCount,
        last_model: lastModel,
        created_at: conv.created_at,
        updated_at: conv.updated_at,
      });

      // Mark as migrated
      await execute(
        "UPDATE ai_conversations SET migrated_at = datetime('now') WHERE id = $1",
        [conv.id]
      );

      migrated++;
      debugLog.ai("INFO", `Migrated conversation ${conv.id} → ${sessionFile}`, {
        title: conv.title,
        messageCount: messages.length,
      });
    } catch (err) {
      debugLog.ai("ERROR", `Failed to migrate conversation ${conv.id}`, {
        error: (err as any)?.message,
        title: conv.title,
      });
      // Continue with other conversations — don't let one failure block all
    }
  }

  debugLog.ai("INFO", `Migration complete: ${migrated}/${conversations.length} conversations`);
  return migrated;
}

/**
 * Check if migration is needed and run it if so.
 * Called from app initialization.
 */
export async function runSessionMigrationIfNeeded(): Promise<void> {
  try {
    // Only run if session manager is enabled
    const { settingsRepo } = await import("../repositories");
    const enabled = await settingsRepo.get("ai_use_session_manager");
    if (enabled !== "true") return;

    await migrateConversationsToSessions();
  } catch (err) {
    debugLog.ai("ERROR", "Session migration check failed", {
      error: (err as any)?.message,
    });
  }
}
