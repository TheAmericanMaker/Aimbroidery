import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { mailboxRepo } from "./repositories";
import { credentialVault } from "./credentialVault";
import { getSmtpConfig } from "./email";
import type { SmtpConfig } from "./email";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ImapConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}

export interface EmailEnvelope {
  uid: number;
  from_address: string;
  from_name: string;
  to_address: string;
  subject: string;
  date: string;
  is_read: boolean;
  has_attachments: boolean;
  folder: string;
  snippet: string;
}

export interface AttachmentInfo {
  filename: string;
  mime_type: string;
  size: number;
  part_index: number;
}

export interface EmailFull {
  uid: number;
  from_address: string;
  from_name: string;
  to_address: string;
  subject: string;
  date: string;
  is_read: boolean;
  body_text: string;
  body_html: string;
  attachments: AttachmentInfo[];
  folder: string;
}

export interface FetchEmailsResult {
  emails: EmailEnvelope[];
  total_count: number;
}

export interface SendWithAttachmentsOptions {
  to: string;
  toName?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  attachments: { filename: string; mime_type: string; data: string }[];
}

// ---------------------------------------------------------------------------
// IMAP config helpers
// ---------------------------------------------------------------------------

const IMAP_KEYS = [
  "imap_host",
  "imap_port",
  "imap_username",
  "imap_password",
  "imap_tls",
] as const;

export async function getImapConfig(): Promise<ImapConfig | null> {
  const vals = await credentialVault.getMultiple([...IMAP_KEYS]);
  if (!vals.imap_host) return null;
  return {
    host: vals.imap_host,
    port: parseInt(vals.imap_port) || 993,
    username: vals.imap_username || "",
    password: vals.imap_password || "",
    tls: vals.imap_tls !== "false",
  };
}

export async function isImapConfigured(): Promise<boolean> {
  return (await getImapConfig()) !== null;
}

// ---------------------------------------------------------------------------
// IMAP operations
// ---------------------------------------------------------------------------

export async function testImapConnection(config: ImapConfig): Promise<{ success: boolean; message: string }> {
  return invoke<{ success: boolean; message: string }>("test_imap_connection", { config });
}

export async function fetchFolder(
  folder: string,
  page = 0,
  pageSize = 50,
): Promise<FetchEmailsResult> {
  const config = await getImapConfig();
  if (!config) throw new Error("IMAP not configured");

  const result = await invoke<FetchEmailsResult>("fetch_emails", {
    request: { config, folder, page, page_size: pageSize },
  });

  // Update local cache
  const cacheRows = result.emails.map((e) => ({
    uid: e.uid,
    folder: e.folder,
    from_address: e.from_address,
    from_name: e.from_name,
    to_address: e.to_address,
    subject: e.subject,
    date: e.date,
    is_read: e.is_read ? 1 : 0,
    has_attachments: e.has_attachments ? 1 : 0,
    snippet: e.snippet,
  }));
  await mailboxRepo.upsertCachedEmails(cacheRows);

  return result;
}

export async function openEmail(folder: string, uid: number): Promise<EmailFull> {
  const config = await getImapConfig();
  if (!config) throw new Error("IMAP not configured");

  const email = await invoke<EmailFull>("fetch_email_body", { config, folder, uid });

  // Update read status in cache
  await mailboxRepo.markCachedRead(uid, folder, true);

  return email;
}

export async function deleteEmail(folder: string, uid: number): Promise<void> {
  const config = await getImapConfig();
  if (!config) throw new Error("IMAP not configured");

  await invoke("delete_email", { config, folder, uid });
  await mailboxRepo.deleteCachedEmail(uid, folder);
}

export async function toggleRead(folder: string, uid: number, read: boolean): Promise<void> {
  const config = await getImapConfig();
  if (!config) throw new Error("IMAP not configured");

  await invoke("mark_email_read", { config, folder, uid, read });
  await mailboxRepo.markCachedRead(uid, folder, read);
}

export async function downloadAttachment(
  folder: string,
  uid: number,
  partIndex: number,
  filename: string,
): Promise<void> {
  const config = await getImapConfig();
  if (!config) throw new Error("IMAP not configured");

  const b64 = await invoke<string>("download_attachment", {
    config,
    folder,
    uid,
    part_index: partIndex,
  });

  // Decode and save via file dialog
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  const filePath = await save({ defaultPath: filename });
  if (filePath) {
    await writeFile(filePath, bytes);
  }
}

// ---------------------------------------------------------------------------
// SMTP with attachments
// ---------------------------------------------------------------------------

export async function sendWithAttachments(opts: SendWithAttachmentsOptions): Promise<{ success: boolean; message: string }> {
  const smtpConfig: SmtpConfig | null = await getSmtpConfig();
  if (!smtpConfig) throw new Error("SMTP not configured");

  return invoke<{ success: boolean; message: string }>("send_email_with_attachments", {
    request: {
      config: smtpConfig,
      to_email: opts.to,
      to_name: opts.toName || null,
      subject: opts.subject,
      body: opts.body,
      body_html: opts.bodyHtml || null,
      attachments: opts.attachments,
    },
  });
}
