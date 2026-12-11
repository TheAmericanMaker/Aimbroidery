import { query, execute } from "../database";

export interface AIConversation {
  id: number;
  entity_type: string | null;
  entity_id: number | null;
  title: string;
  user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AIMessage {
  id: number;
  conversation_id: number;
  role: "user" | "assistant" | "system";
  content: string;
  model: string | null;
  created_at: string;
}

export async function createConversation(
  title: string,
  entityType?: string | null,
  entityId?: number | null,
  userId?: number | null
): Promise<{ lastInsertId: number }> {
  return execute(
    "INSERT INTO ai_conversations (title, entity_type, entity_id, user_id) VALUES ($1, $2, $3, $4)",
    [title, entityType ?? null, entityId ?? null, userId ?? null]
  );
}

export async function addMessage(
  conversationId: number,
  role: "user" | "assistant" | "system",
  content: string,
  model?: string | null
): Promise<{ lastInsertId: number }> {
  const result = await execute(
    "INSERT INTO ai_messages (conversation_id, role, content, model) VALUES ($1, $2, $3, $4)",
    [conversationId, role, content, model ?? null]
  );
  await execute(
    "UPDATE ai_conversations SET updated_at = datetime('now') WHERE id = $1",
    [conversationId]
  );
  return result;
}

export async function getConversation(id: number): Promise<AIConversation | null> {
  const rows = await query<AIConversation>("SELECT * FROM ai_conversations WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function getMessages(conversationId: number): Promise<AIMessage[]> {
  return query<AIMessage>(
    "SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC",
    [conversationId]
  );
}

export async function getConversationsForEntity(
  entityType: string,
  entityId: number
): Promise<AIConversation[]> {
  return query<AIConversation>(
    "SELECT * FROM ai_conversations WHERE entity_type = $1 AND entity_id = $2 ORDER BY updated_at DESC",
    [entityType, entityId]
  );
}

export async function getRecentConversations(limit = 20): Promise<AIConversation[]> {
  return query<AIConversation>(
    "SELECT * FROM ai_conversations ORDER BY updated_at DESC LIMIT $1",
    [limit]
  );
}

export async function updateTitle(id: number, title: string): Promise<void> {
  await execute("UPDATE ai_conversations SET title = $1, updated_at = datetime('now') WHERE id = $2", [title, id]);
}

export async function deleteConversation(id: number): Promise<void> {
  await execute("DELETE FROM ai_messages WHERE conversation_id = $1", [id]);
  await execute("DELETE FROM ai_conversations WHERE id = $1", [id]);
}
