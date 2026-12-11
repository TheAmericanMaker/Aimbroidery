import { query, execute } from "../database";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CachedEmail {
  id: number;
  uid: number;
  folder: string;
  from_address: string;
  from_name: string;
  to_address: string;
  subject: string;
  date: string;
  is_read: number;
  has_attachments: number;
  snippet: string;
  cached_at: string;
}

export interface EmailDraft {
  id: number;
  to_address: string;
  to_name: string;
  subject: string;
  body: string;
  reply_to_uid: number | null;
  reply_to_folder: string | null;
  attachments_json: string;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Cache operations
// ---------------------------------------------------------------------------

export async function getCachedEmails(
  folder: string,
  limit = 50,
  offset = 0,
): Promise<CachedEmail[]> {
  return query<CachedEmail>(
    "SELECT * FROM mailbox_cache WHERE folder = $1 ORDER BY date DESC LIMIT $2 OFFSET $3",
    [folder, limit, offset],
  );
}

export async function upsertCachedEmails(
  emails: Omit<CachedEmail, "id" | "cached_at">[],
): Promise<void> {
  for (const e of emails) {
    await execute(
      `INSERT INTO mailbox_cache (uid, folder, from_address, from_name, to_address, subject, date, is_read, has_attachments, snippet)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (uid, folder) DO UPDATE SET
         is_read = excluded.is_read,
         has_attachments = excluded.has_attachments,
         snippet = excluded.snippet,
         cached_at = datetime('now')`,
      [e.uid, e.folder, e.from_address, e.from_name, e.to_address, e.subject, e.date, e.is_read, e.has_attachments, e.snippet],
    );
  }
}

export async function markCachedRead(uid: number, folder: string, read: boolean): Promise<void> {
  await execute(
    "UPDATE mailbox_cache SET is_read = $1 WHERE uid = $2 AND folder = $3",
    [read ? 1 : 0, uid, folder],
  );
}

export async function deleteCachedEmail(uid: number, folder: string): Promise<void> {
  await execute("DELETE FROM mailbox_cache WHERE uid = $1 AND folder = $2", [uid, folder]);
}

export async function clearCache(folder?: string): Promise<void> {
  if (folder) {
    await execute("DELETE FROM mailbox_cache WHERE folder = $1", [folder]);
  } else {
    await execute("DELETE FROM mailbox_cache", []);
  }
}

// ---------------------------------------------------------------------------
// Draft operations
// ---------------------------------------------------------------------------

export async function getDrafts(): Promise<EmailDraft[]> {
  return query<EmailDraft>(
    "SELECT * FROM email_drafts ORDER BY updated_at DESC",
    [],
  );
}

export async function getDraftById(id: number): Promise<EmailDraft | undefined> {
  const rows = await query<EmailDraft>(
    "SELECT * FROM email_drafts WHERE id = $1",
    [id],
  );
  return rows[0] ?? undefined;
}

export async function saveDraft(
  draft: Omit<EmailDraft, "id" | "created_at" | "updated_at">,
  id?: number,
): Promise<{ lastInsertId: number }> {
  if (id) {
    await execute(
      `UPDATE email_drafts SET to_address = $1, to_name = $2, subject = $3, body = $4,
       reply_to_uid = $5, reply_to_folder = $6, attachments_json = $7, updated_at = datetime('now')
       WHERE id = $8`,
      [draft.to_address, draft.to_name, draft.subject, draft.body, draft.reply_to_uid, draft.reply_to_folder, draft.attachments_json, id],
    );
    return { lastInsertId: id };
  }
  const result = await execute(
    `INSERT INTO email_drafts (to_address, to_name, subject, body, reply_to_uid, reply_to_folder, attachments_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [draft.to_address, draft.to_name, draft.subject, draft.body, draft.reply_to_uid, draft.reply_to_folder, draft.attachments_json],
  );
  return { lastInsertId: result.lastInsertId };
}

export async function deleteDraft(id: number): Promise<void> {
  await execute("DELETE FROM email_drafts WHERE id = $1", [id]);
}