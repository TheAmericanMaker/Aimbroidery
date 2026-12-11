/**
 * sessionIndexRepository.ts — SQL index for fast session lookups.
 *
 * The JSONL session files are the source of truth. This table is a cache
 * that avoids scanning JSONL files for listing/filtering. It can be rebuilt
 * from the session files if missing or corrupt.
 */

import { query, execute } from "../database";

export interface SessionIndexRow {
  id: number;
  session_id: string;
  session_file: string;
  entity_type: string | null;
  entity_id: number | null;
  title: string;
  user_id: number | null;
  message_count: number;
  last_model: string | null;
  created_at: string;
  updated_at: string;
}

export async function upsertSessionIndex(row: Omit<SessionIndexRow, "id">): Promise<void> {
  await execute(
    `INSERT INTO ai_session_index (session_id, session_file, entity_type, entity_id, title, user_id, message_count, last_model, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (session_id) DO UPDATE SET
       title = $5,
       message_count = $7,
       last_model = $8,
       updated_at = $10`,
    [
      row.session_id,
      row.session_file,
      row.entity_type,
      row.entity_id,
      row.title,
      row.user_id,
      row.message_count,
      row.last_model,
      row.created_at,
      row.updated_at,
    ]
  );
}

export async function getSessionIndex(sessionId: string): Promise<SessionIndexRow | null> {
  const rows = await query<SessionIndexRow>(
    "SELECT * FROM ai_session_index WHERE session_id = $1",
    [sessionId]
  );
  return rows[0] ?? null;
}

export async function getSessionsForEntity(
  entityType: string,
  entityId: number
): Promise<SessionIndexRow[]> {
  return query<SessionIndexRow>(
    "SELECT * FROM ai_session_index WHERE entity_type = $1 AND entity_id = $2 ORDER BY updated_at DESC",
    [entityType, entityId]
  );
}

export async function getRecentSessions(limit = 20): Promise<SessionIndexRow[]> {
  return query<SessionIndexRow>(
    "SELECT * FROM ai_session_index ORDER BY updated_at DESC LIMIT $1",
    [limit]
  );
}

export async function deleteSessionIndex(sessionId: string): Promise<void> {
  await execute("DELETE FROM ai_session_index WHERE session_id = $1", [sessionId]);
}

export async function updateSessionTitle(sessionId: string, title: string): Promise<void> {
  await execute(
    "UPDATE ai_session_index SET title = $1, updated_at = datetime('now') WHERE session_id = $2",
    [title, sessionId]
  );
}

export async function updateSessionMessageCount(
  sessionId: string,
  messageCount: number,
  lastModel?: string | null
): Promise<void> {
  await execute(
    "UPDATE ai_session_index SET message_count = $1, last_model = $2, updated_at = datetime('now') WHERE session_id = $3",
    [messageCount, lastModel ?? null, sessionId]
  );
}

export async function clearAllSessionIndexes(): Promise<void> {
  await execute("DELETE FROM ai_session_index", []);
}
