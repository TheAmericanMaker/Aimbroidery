/**
 * sessionBridge.ts — Tauri-compatible session persistence using pi-coding-agent's JSONL format.
 *
 * pi-coding-agent's SessionManager uses Node.js `fs` (sync reads/writes) which
 * cannot run in a Tauri webview. This module reimplements the core JSONL session
 * storage using @tauri-apps/plugin-fs while maintaining format compatibility.
 *
 * Format: Each session is a `.jsonl` file with one JSON entry per line.
 * First line is always a SessionHeader. Subsequent lines are SessionEntry objects.
 * Entries form a tree via `id` / `parentId` fields (supports branching).
 *
 * Future: When we need HTML export, we can feed the JSONL files to
 * pi-coding-agent's `exportFromFile()` in a Node context or Rust sidecar.
 *
 * Portions adapted from pi-coding-agent (https://github.com/badlogic/pi-mono)
 * Copyright (c) 2025 Mario Zechner. Licensed under the MIT License; the full
 * license text is reproduced in the NOTICE file.
 */

import type { AgentMessage } from "@mariozechner/pi-agent-core";
import {
  mkdir,
  writeFile,
  readFile,
  readDir,
  exists,
  BaseDirectory,
} from "@tauri-apps/plugin-fs";

// ---------------------------------------------------------------------------
// Types — compatible with pi-coding-agent's session-manager.ts
// ---------------------------------------------------------------------------

export const CURRENT_SESSION_VERSION = 3;

export interface SessionHeader {
  type: "session";
  version: number;
  id: string;
  timestamp: string;
  cwd: string;
  parentSession?: string;
}

export interface SessionEntryBase {
  type: string;
  id: string;
  parentId: string | null;
  timestamp: string;
}

export interface SessionMessageEntry extends SessionEntryBase {
  type: "message";
  message: AgentMessage;
}

export interface CompactionEntry extends SessionEntryBase {
  type: "compaction";
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  details?: unknown;
  fromHook?: boolean;
}

export interface BranchSummaryEntry extends SessionEntryBase {
  type: "branch_summary";
  fromId: string;
  summary: string;
  details?: unknown;
  fromHook?: boolean;
}

export interface ModelChangeEntry extends SessionEntryBase {
  type: "model_change";
  provider: string;
  modelId: string;
}

export interface ThinkingLevelChangeEntry extends SessionEntryBase {
  type: "thinking_level_change";
  thinkingLevel: string;
}

export interface LabelEntry extends SessionEntryBase {
  type: "label";
  targetId: string;
  label: string | undefined;
}

export interface SessionInfoEntry extends SessionEntryBase {
  type: "session_info";
  name: string;
}

export type SessionEntry =
  | SessionMessageEntry
  | CompactionEntry
  | BranchSummaryEntry
  | ModelChangeEntry
  | ThinkingLevelChangeEntry
  | LabelEntry
  | SessionInfoEntry;

export interface SessionContext {
  messages: AgentMessage[];
  thinkingLevel: string;
  model: { provider: string; modelId: string } | null;
}

export interface SessionInfo {
  /** Relative path from appData to the JSONL file */
  path: string;
  id: string;
  entityType: string | null;
  entityId: number | null;
  name?: string;
  created: Date;
  modified: Date;
  messageCount: number;
  firstMessage: string;
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

const SESSION_BASE = "ai-sessions";


/**
 * Get the session directory for an entity type, or "general" for unscoped chats.
 * Directory structure mirrors the design doc:
 *   ai-sessions/general/
 *   ai-sessions/design--42/
 *   ai-sessions/order--15/
 *   ai-sessions/customer--7/
 */
export function getEntityDir(entityType?: string | null, entityId?: number | null): string {
  if (entityType && entityId != null) {
    return `${SESSION_BASE}/${entityType}--${entityId}`;
  }
  return `${SESSION_BASE}/general`;
}

async function ensureDir(relativePath: string): Promise<void> {
  const dirExists = await exists(relativePath, { baseDir: BaseDirectory.AppData });
  if (!dirExists) {
    await mkdir(relativePath, { baseDir: BaseDirectory.AppData, recursive: true });
  }
}

// ---------------------------------------------------------------------------
// UUID generation (browser-compatible)
// ---------------------------------------------------------------------------

function uuid(): string {
  return crypto.randomUUID();
}

// ---------------------------------------------------------------------------
// Session CRUD
// ---------------------------------------------------------------------------

/**
 * Create a new session and write the header. Returns the session info.
 */
export async function createSession(
  entityType?: string | null,
  entityId?: number | null,
): Promise<{ sessionId: string; sessionFile: string }> {
  const dir = getEntityDir(entityType, entityId);
  await ensureDir(dir);

  const sessionId = uuid();
  const timestamp = new Date().toISOString();
  const safeTimestamp = timestamp.replace(/:/g, "_");
  const filename = `${safeTimestamp}_${sessionId}.jsonl`;
  const sessionFile = `${dir}/${filename}`;

  const header: SessionHeader = {
    type: "session",
    version: CURRENT_SESSION_VERSION,
    id: sessionId,
    timestamp,
    cwd: dir,
  };

  await writeFile(sessionFile, new TextEncoder().encode(JSON.stringify(header) + "\n"), {
    baseDir: BaseDirectory.AppData,
  });

  return { sessionId, sessionFile };
}

/**
 * Append an entry to an existing session file.
 * Returns the entry's ID.
 */
export async function appendEntry(
  sessionFile: string,
  entry: SessionEntry,
): Promise<string> {
  // Read existing content and append (Tauri plugin-fs doesn't have appendFile)
  let existing = "";
  try {
    const bytes = await readFile(sessionFile, { baseDir: BaseDirectory.AppData });
    existing = new TextDecoder().decode(bytes);
  } catch {
    // File doesn't exist yet — shouldn't happen after createSession
  }

  const line = JSON.stringify(entry) + "\n";
  await writeFile(
    sessionFile,
    new TextEncoder().encode(existing + line),
    { baseDir: BaseDirectory.AppData },
  );

  return entry.id;
}

/**
 * Append a message entry to a session. Convenience wrapper around appendEntry.
 */
export async function appendMessage(
  sessionFile: string,
  message: AgentMessage,
  parentId: string | null,
): Promise<string> {
  const entry: SessionMessageEntry = {
    type: "message",
    id: uuid(),
    parentId,
    timestamp: new Date().toISOString(),
    message,
  };
  return appendEntry(sessionFile, entry);
}

/**
 * Load all entries from a session JSONL file.
 */
export async function loadEntries(sessionFile: string): Promise<{
  header: SessionHeader | null;
  entries: SessionEntry[];
}> {
  try {
    const bytes = await readFile(sessionFile, { baseDir: BaseDirectory.AppData });
    const content = new TextDecoder().decode(bytes).trim();
    if (!content) return { header: null, entries: [] };

    const lines = content.split("\n");
    let header: SessionHeader | null = null;
    const entries: SessionEntry[] = [];

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.type === "session") {
          header = parsed as SessionHeader;
        } else {
          entries.push(parsed as SessionEntry);
        }
      } catch {
        // Skip malformed lines
      }
    }

    return { header, entries };
  } catch {
    return { header: null, entries: [] };
  }
}

// ---------------------------------------------------------------------------
// Context building — port of pi-coding-agent's buildSessionContext
// ---------------------------------------------------------------------------

/**
 * Build the message array that should be passed to the LLM from session entries.
 * This is the key function that fixes conversation resume — the agent sees the
 * full conversation history, not just display messages.
 *
 * Handles compaction: if a compaction entry exists on the path from root to leaf,
 * the summary replaces older messages and only "kept" messages plus post-compaction
 * messages are included.
 */
export function buildSessionContext(
  entries: SessionEntry[],
  leafId?: string | null,
): SessionContext {
  const byId = new Map<string, SessionEntry>();
  for (const entry of entries) {
    byId.set(entry.id, entry);
  }

  // Find leaf
  if (leafId === null) {
    return { messages: [], thinkingLevel: "off", model: null };
  }

  let leaf: SessionEntry | undefined;
  if (leafId) {
    leaf = byId.get(leafId);
  }
  if (!leaf && entries.length > 0) {
    leaf = entries[entries.length - 1];
  }
  if (!leaf) {
    return { messages: [], thinkingLevel: "off", model: null };
  }

  // Walk from leaf to root, collecting path
  const path: SessionEntry[] = [];
  let current: SessionEntry | undefined = leaf;
  while (current) {
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }

  // Extract settings and find compaction
  let thinkingLevel = "off";
  let model: { provider: string; modelId: string } | null = null;
  let compaction: CompactionEntry | null = null;

  for (const entry of path) {
    if (entry.type === "thinking_level_change") {
      thinkingLevel = entry.thinkingLevel;
    } else if (entry.type === "model_change") {
      model = { provider: entry.provider, modelId: entry.modelId };
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      const msg = entry.message as any;
      if (msg.provider && msg.model) {
        model = { provider: msg.provider, modelId: msg.model };
      }
    } else if (entry.type === "compaction") {
      compaction = entry;
    }
  }

  // Build messages
  const messages: AgentMessage[] = [];

  const appendMsg = (entry: SessionEntry) => {
    if (entry.type === "message") {
      messages.push(entry.message);
    } else if (entry.type === "branch_summary" && entry.summary) {
      // Inject branch summary as a system-like message
      messages.push({
        role: "user",
        content: `[Branch context summary]: ${entry.summary}`,
        timestamp: new Date(entry.timestamp).getTime(),
      });
    }
  };

  if (compaction) {
    // Emit compaction summary as a system-like user message
    messages.push({
      role: "user",
      content: `[Conversation summary — earlier messages were compacted to save context]:\n${compaction.summary}`,
      timestamp: new Date(compaction.timestamp).getTime(),
    });

    const compactionIdx = path.findIndex(
      (e) => e.type === "compaction" && e.id === compaction!.id,
    );

    // Emit kept messages (before compaction, starting from firstKeptEntryId)
    let foundFirstKept = false;
    for (let i = 0; i < compactionIdx; i++) {
      const entry = path[i];
      if (entry.id === compaction.firstKeptEntryId) {
        foundFirstKept = true;
      }
      if (foundFirstKept) {
        appendMsg(entry);
      }
    }

    // Emit messages after compaction
    for (let i = compactionIdx + 1; i < path.length; i++) {
      appendMsg(path[i]);
    }
  } else {
    // No compaction — emit all messages
    for (const entry of path) {
      appendMsg(entry);
    }
  }

  return { messages, thinkingLevel, model };
}

// ---------------------------------------------------------------------------
// Session listing
// ---------------------------------------------------------------------------

/**
 * List sessions for a specific entity, or all sessions if no entity given.
 * Returns sorted by modified date (most recent first).
 */
export async function listSessions(
  entityType?: string | null,
  entityId?: number | null,
): Promise<SessionInfo[]> {
  const dir = getEntityDir(entityType, entityId);
  return listSessionsInDir(dir, entityType ?? null, entityId ?? null);
}

/**
 * List all sessions across all entity directories.
 */
export async function listAllSessions(): Promise<SessionInfo[]> {
  const baseDirExists = await exists(SESSION_BASE, { baseDir: BaseDirectory.AppData });
  if (!baseDirExists) return [];

  const subdirs = await readDir(SESSION_BASE, { baseDir: BaseDirectory.AppData });
  const allSessions: SessionInfo[] = [];

  for (const entry of subdirs) {
    if (!(entry as any).isDirectory) continue;
    const dirName = entry.name;
    if (!dirName) continue;

    // Parse entity from directory name
    let entityType: string | null = null;
    let entityId: number | null = null;
    const match = dirName.match(/^(.+)--(\d+)$/);
    if (match) {
      entityType = match[1];
      entityId = parseInt(match[2], 10);
    }

    const sessions = await listSessionsInDir(
      `${SESSION_BASE}/${dirName}`,
      entityType,
      entityId,
    );
    allSessions.push(...sessions);
  }

  // Sort by modified date, most recent first
  allSessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  return allSessions;
}

async function listSessionsInDir(
  dir: string,
  entityType: string | null,
  entityId: number | null,
): Promise<SessionInfo[]> {
  const dirExists = await exists(dir, { baseDir: BaseDirectory.AppData });
  if (!dirExists) return [];

  const files = await readDir(dir, { baseDir: BaseDirectory.AppData });
  const sessions: SessionInfo[] = [];

  for (const file of files) {
    if (!file.name || !file.name.endsWith(".jsonl")) continue;

    const filePath = `${dir}/${file.name}`;
    try {
      const { header, entries } = await loadEntries(filePath);
      if (!header) continue;

      // Count messages and get first user message for preview
      let messageCount = 0;
      let firstMessage = "";
      let sessionName: string | undefined;

      for (const entry of entries) {
        if (entry.type === "message") {
          messageCount++;
          if (!firstMessage && entry.message.role === "user") {
            const content = entry.message.content;
            if (typeof content === "string") {
              firstMessage = content.slice(0, 100);
            } else if (Array.isArray(content)) {
              const textBlock = content.find((b: any) => b.type === "text");
              if (textBlock && "text" in textBlock) {
                firstMessage = (textBlock as any).text.slice(0, 100);
              }
            }
          }
        } else if (entry.type === "session_info") {
          sessionName = (entry as SessionInfoEntry).name;
        }
      }

      sessions.push({
        path: filePath,
        id: header.id,
        entityType,
        entityId,
        name: sessionName,
        created: new Date(header.timestamp),
        modified: new Date(
          entries.length > 0
            ? entries[entries.length - 1].timestamp
            : header.timestamp,
        ),
        messageCount,
        firstMessage,
      });
    } catch {
      // Skip corrupt files
    }
  }

  sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  return sessions;
}

// ---------------------------------------------------------------------------
// Session deletion
// ---------------------------------------------------------------------------

/**
 * Delete a session by removing its JSONL file.
 * Uses Tauri's fs plugin — the file is gone, not moved to trash.
 */
export async function deleteSession(sessionFile: string): Promise<void> {
  // Tauri plugin-fs doesn't have a delete/remove function in all versions.
  // We overwrite with empty content as a safe fallback, or use the remove API.
  try {
    const { remove } = await import("@tauri-apps/plugin-fs");
    await remove(sessionFile, { baseDir: BaseDirectory.AppData });
  } catch {
    // If remove isn't available, overwrite with empty
    await writeFile(sessionFile, new TextEncoder().encode(""), {
      baseDir: BaseDirectory.AppData,
    });
  }
}

// ---------------------------------------------------------------------------
// Branching
// ---------------------------------------------------------------------------

/**
 * Branch from a specific entry. Returns the entry ID that becomes the new leaf.
 * After branching, new messages appended with `parentId = branchFromId` will
 * create a divergent path in the tree.
 */
export function getBranchParentId(
  entries: SessionEntry[],
  branchFromId: string,
): string | null {
  // The branch point's parentId becomes the new chain's parent
  const entry = entries.find((e) => e.id === branchFromId);
  return entry?.parentId ?? null;
}

/**
 * Get the leaf entry ID (last entry in the main branch).
 */
export function getLeafId(entries: SessionEntry[]): string | null {
  if (entries.length === 0) return null;
  return entries[entries.length - 1].id;
}

/**
 * Rename a session by appending a SessionInfoEntry.
 */
export async function renameSession(
  sessionFile: string,
  name: string,
  parentId: string | null,
): Promise<string> {
  const entry: SessionInfoEntry = {
    type: "session_info",
    id: uuid(),
    parentId,
    timestamp: new Date().toISOString(),
    name,
  };
  return appendEntry(sessionFile, entry);
}

// ---------------------------------------------------------------------------
// Migration helper — convert old SQL messages to JSONL entries
// ---------------------------------------------------------------------------

export interface LegacyMessage {
  role: "user" | "assistant" | "system";
  content: string;
  model?: string | null;
  created_at: string;
}

/**
 * Convert legacy SQL conversation messages to a JSONL session file.
 * Used during the one-time migration from ai_conversations/ai_messages tables.
 */
export async function migrateConversation(
  entityType: string | null,
  entityId: number | null,
  messages: LegacyMessage[],
  title: string,
): Promise<{ sessionId: string; sessionFile: string }> {
  const { sessionId, sessionFile } = await createSession(entityType, entityId);

  let lastEntryId: string | null = null;

  // Add a title entry
  if (title) {
    const titleEntry: SessionInfoEntry = {
      type: "session_info",
      id: uuid(),
      parentId: null,
      timestamp: messages[0]?.created_at ?? new Date().toISOString(),
      name: title,
    };
    lastEntryId = await appendEntry(sessionFile, titleEntry);
  }

  // Convert messages (skip system role — system prompts aren't stored in sessions)
  for (const msg of messages) {
    if (msg.role === "system") continue;

    const agentMessage = {
      role: msg.role as "user" | "assistant",
      content: msg.content,
      timestamp: new Date(msg.created_at).getTime(),
    } as AgentMessage;

    const entry: SessionMessageEntry = {
      type: "message",
      id: uuid(),
      parentId: lastEntryId,
      timestamp: msg.created_at,
      message: agentMessage,
    };

    lastEntryId = await appendEntry(sessionFile, entry);
  }

  return { sessionId, sessionFile };
}

// ---------------------------------------------------------------------------
// HTML Export — Rich interactive viewer
// ---------------------------------------------------------------------------

/**
 * Export a session's conversation to a standalone HTML file.
 *
 * The HTML is completely self-contained — no external dependencies.
 * Includes: markdown rendering, tool call display (collapsible),
 * session stats header, dark/light theme toggle, compaction entries,
 * branch summaries, and print-friendly layout.
 *
 * Approach inspired by pi-coding-agent's export: session data is
 * base64-encoded into a <script> tag, then parsed and rendered
 * client-side by an embedded JS module.
 */
export function exportSessionToHTML(
  entries: SessionEntry[],
  title?: string,
  header?: SessionHeader | null,
): string {
  const sessionTitle = title || "Aimbroidery AI Conversation";

  // Build session data payload
  const sessionData = {
    title: sessionTitle,
    header: header || null,
    entries,
    exportDate: new Date().toISOString(),
  };

  // Base64-encode to avoid any escaping issues
  const jsonStr = JSON.stringify(sessionData);
  // btoa only works with latin1 — use a Uint8Array approach for safety
  const bytes = new TextEncoder().encode(jsonStr);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Data = btoa(binary);

  return EXPORT_TEMPLATE.replace("{{SESSION_DATA}}", base64Data).replace("{{TITLE}}", escapeHtmlForAttr(sessionTitle));
}

function escapeHtmlForAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------------------------------------------------------------------------
// Self-contained HTML template
// ---------------------------------------------------------------------------

const EXPORT_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{{TITLE}}</title>
  <style>
    /* === Reset & base === */
    *, *::before, *::after { margin: 0; padding: 0; box-sizing: border-box; }

    :root {
      --font-sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      --font-mono: ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, monospace;
      --max-width: 820px;
      --radius: 8px;
      --radius-sm: 4px;
    }

    /* Light theme (default) */
    :root {
      --bg: #f5f5f7;
      --surface: #ffffff;
      --surface-alt: #f0f0f2;
      --text: #1d1d1f;
      --text-secondary: #6e6e73;
      --text-muted: #a1a1a6;
      --border: #d2d2d7;
      --border-light: #e8e8ed;
      --accent: #0071e3;
      --accent-light: #e3f0ff;
      --user-bg: #e8f0fe;
      --user-border: #4285f4;
      --assistant-bg: #ffffff;
      --tool-bg: #f8f9fa;
      --tool-success: #e6f4ea;
      --tool-error: #fce8e6;
      --tool-border: #e0e0e0;
      --compaction-bg: #fff8e1;
      --compaction-border: #f9a825;
      --branch-bg: #f3e5f5;
      --branch-border: #9c27b0;
      --code-bg: #f5f5f5;
      --code-border: #e0e0e0;
      --diff-add: #1a7f37;
      --diff-add-bg: #dafbe1;
      --diff-del: #cf222e;
      --diff-del-bg: #ffebe9;
      --shadow: 0 1px 3px rgba(0,0,0,0.08);
    }

    /* Dark theme */
    .dark {
      --bg: #1c1c1e;
      --surface: #2c2c2e;
      --surface-alt: #3a3a3c;
      --text: #f5f5f7;
      --text-secondary: #a1a1a6;
      --text-muted: #6e6e73;
      --border: #48484a;
      --border-light: #3a3a3c;
      --accent: #64a8ff;
      --accent-light: #1c3a5e;
      --user-bg: #1c3a5e;
      --user-border: #64a8ff;
      --assistant-bg: #2c2c2e;
      --tool-bg: #252527;
      --tool-success: #1a3326;
      --tool-error: #3d1c1c;
      --tool-border: #48484a;
      --compaction-bg: #3d3520;
      --compaction-border: #f9a825;
      --branch-bg: #2d1f33;
      --branch-border: #ce93d8;
      --code-bg: #1e1e20;
      --code-border: #48484a;
      --diff-add: #3fb950;
      --diff-add-bg: #1a3326;
      --diff-del: #f85149;
      --diff-del-bg: #3d1c1c;
      --shadow: 0 1px 3px rgba(0,0,0,0.3);
    }

    body {
      font-family: var(--font-sans);
      font-size: 15px;
      line-height: 1.6;
      color: var(--text);
      background: var(--bg);
      -webkit-font-smoothing: antialiased;
    }

    .container {
      max-width: var(--max-width);
      margin: 0 auto;
      padding: 2rem 1.5rem;
    }

    /* === Header === */
    .session-header {
      background: var(--surface);
      border: 1px solid var(--border-light);
      border-radius: var(--radius);
      padding: 1.25rem 1.5rem;
      margin-bottom: 1.5rem;
      box-shadow: var(--shadow);
    }
    .session-header h1 {
      font-size: 1.2rem;
      font-weight: 600;
      margin-bottom: 0.5rem;
    }
    .session-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem 1.5rem;
      font-size: 0.8rem;
      color: var(--text-secondary);
    }
    .session-meta span { white-space: nowrap; }
    .stat-label { color: var(--text-muted); margin-right: 0.25rem; }

    /* === Theme toggle === */
    .theme-toggle {
      position: fixed;
      top: 1rem;
      right: 1rem;
      z-index: 100;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 6px 12px;
      font-size: 0.75rem;
      font-family: var(--font-sans);
      color: var(--text-secondary);
      cursor: pointer;
      box-shadow: var(--shadow);
      transition: background 0.2s, color 0.2s;
    }
    .theme-toggle:hover {
      color: var(--text);
      background: var(--surface-alt);
    }

    /* === Messages === */
    .messages { display: flex; flex-direction: column; gap: 1rem; }

    .msg {
      border-radius: var(--radius);
      overflow: hidden;
    }

    /* User message */
    .msg-user {
      background: var(--user-bg);
      border-left: 3px solid var(--user-border);
      padding: 0.875rem 1.125rem;
    }
    .msg-user .msg-role { color: var(--user-border); }

    /* Assistant message */
    .msg-assistant {
      background: var(--assistant-bg);
      border: 1px solid var(--border-light);
      padding: 0.875rem 1.125rem;
      box-shadow: var(--shadow);
    }

    .msg-role {
      font-weight: 600;
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
      margin-bottom: 0.375rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .msg-time {
      font-weight: 400;
      font-size: 0.7rem;
      color: var(--text-muted);
      letter-spacing: 0;
      text-transform: none;
    }

    .msg-body {
      font-size: 0.9rem;
      line-height: 1.65;
    }

    /* === Tool calls === */
    .tool-group {
      margin-top: 0.75rem;
      border: 1px solid var(--tool-border);
      border-radius: var(--radius-sm);
      overflow: hidden;
    }
    .tool-header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--tool-bg);
      font-size: 0.8rem;
      cursor: pointer;
      user-select: none;
    }
    .tool-header:hover { opacity: 0.85; }
    .tool-chevron {
      transition: transform 0.15s;
      flex-shrink: 0;
      color: var(--text-muted);
    }
    .tool-group.open .tool-chevron { transform: rotate(90deg); }
    .tool-name { font-weight: 600; color: var(--accent); }
    .tool-summary { color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tool-status {
      margin-left: auto;
      font-size: 0.7rem;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 3px;
      flex-shrink: 0;
    }
    .tool-status.success { background: var(--tool-success); color: var(--diff-add); }
    .tool-status.error { background: var(--tool-error); color: var(--diff-del); }

    .tool-body {
      display: none;
      padding: 0.625rem 0.75rem;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      line-height: 1.5;
      background: var(--surface-alt);
      border-top: 1px solid var(--tool-border);
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .tool-group.open .tool-body { display: block; }
    .tool-body .label { color: var(--text-muted); font-weight: 600; }

    /* === Compaction / Branch entries === */
    .entry-compaction {
      background: var(--compaction-bg);
      border-left: 3px solid var(--compaction-border);
      border-radius: var(--radius-sm);
      padding: 0.625rem 1rem;
      font-size: 0.82rem;
      cursor: pointer;
    }
    .entry-compaction .entry-label { font-weight: 600; color: var(--compaction-border); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; }
    .entry-compaction .entry-preview { color: var(--text-secondary); margin-top: 0.25rem; }
    .entry-compaction .entry-full { display: none; margin-top: 0.5rem; white-space: pre-wrap; }
    .entry-compaction.open .entry-preview { display: none; }
    .entry-compaction.open .entry-full { display: block; }

    .entry-branch {
      background: var(--branch-bg);
      border-left: 3px solid var(--branch-border);
      border-radius: var(--radius-sm);
      padding: 0.625rem 1rem;
      font-size: 0.82rem;
    }
    .entry-branch .entry-label { font-weight: 600; color: var(--branch-border); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; }

    .entry-model-change {
      font-size: 0.78rem;
      color: var(--text-muted);
      padding: 0.25rem 0;
      text-align: center;
    }
    .entry-model-change strong { color: var(--accent); }

    /* === Markdown rendering === */
    .md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { font-weight: 600; margin: 0.75em 0 0.25em; }
    .md h1 { font-size: 1.15em; } .md h2 { font-size: 1.08em; } .md h3 { font-size: 1em; }
    .md p { margin: 0; }
    .md p + p { margin-top: 0.6em; }
    .md ul, .md ol { padding-left: 1.5em; margin: 0.4em 0; }
    .md li { margin: 0.15em 0; }
    .md blockquote { border-left: 3px solid var(--border); padding-left: 0.75em; color: var(--text-secondary); margin: 0.5em 0; }
    .md a { color: var(--accent); text-decoration: underline; }
    .md code {
      font-family: var(--font-mono);
      font-size: 0.88em;
      background: var(--code-bg);
      border: 1px solid var(--code-border);
      border-radius: 3px;
      padding: 0.1em 0.35em;
    }
    .md pre {
      background: var(--code-bg);
      border: 1px solid var(--code-border);
      border-radius: var(--radius-sm);
      padding: 0.75em 1em;
      overflow-x: auto;
      margin: 0.5em 0;
    }
    .md pre code {
      background: none;
      border: none;
      padding: 0;
      font-size: 0.85em;
      line-height: 1.5;
    }
    .md table { border-collapse: collapse; width: 100%; margin: 0.5em 0; font-size: 0.88em; }
    .md th, .md td { border: 1px solid var(--border); padding: 0.35em 0.65em; text-align: left; }
    .md th { background: var(--surface-alt); font-weight: 600; }
    .md hr { border: none; border-top: 1px solid var(--border); margin: 1em 0; }
    .md strong { font-weight: 600; }
    .md em { font-style: italic; }

    /* === Footer === */
    .export-footer {
      margin-top: 2rem;
      padding-top: 1rem;
      border-top: 1px solid var(--border-light);
      text-align: center;
      font-size: 0.72rem;
      color: var(--text-muted);
    }

    /* === Print === */
    @media print {
      body { background: white; color: black; }
      .theme-toggle { display: none; }
      .container { padding: 0.5rem; max-width: 100%; }
      .msg, .session-header { break-inside: avoid; box-shadow: none; }
      .tool-group.open .tool-body { display: block; }
    }

    /* === Responsive === */
    @media (max-width: 600px) {
      .container { padding: 1rem 0.75rem; }
      .session-meta { gap: 0.4rem 1rem; }
    }
  </style>
</head>
<body>
  <button class="theme-toggle" id="theme-toggle" title="Toggle dark/light theme">🌙 Dark</button>
  <div class="container">
    <div id="session-header"></div>
    <div class="messages" id="messages"></div>
    <div class="export-footer" id="footer"></div>
  </div>

  <script id="session-data" type="application/json">{{SESSION_DATA}}</script>
  <script>
  (function() {
    'use strict';

    // ── Data loading ──
    const raw = document.getElementById('session-data').textContent;
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const data = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    const { title, header, entries, exportDate } = data;

    // ── Theme toggle ──
    const toggle = document.getElementById('theme-toggle');
    let dark = false;
    toggle.addEventListener('click', () => {
      dark = !dark;
      document.documentElement.classList.toggle('dark', dark);
      toggle.textContent = dark ? '☀️ Light' : '🌙 Dark';
    });

    // ── Lightweight markdown renderer ──
    function escapeHtml(s) {
      return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function renderMarkdown(text) {
      if (!text) return '';
      // Normalize line endings
      text = text.replace(/\\r\\n/g, '\\n');

      // Fenced code blocks
      text = text.replace(/\\x60\\x60\\x60(\\w*)\\n([\\s\\S]*?)\\x60\\x60\\x60/g, function(_, lang, code) {
        return '<pre><code' + (lang ? ' class="lang-' + escapeHtml(lang) + '"' : '') + '>' + escapeHtml(code.replace(/\\n$/, '')) + '</code></pre>';
      });

      // Process block-level elements
      const lines = text.split('\\n');
      const out = [];
      let inList = false;
      let listType = '';
      let inTable = false;
      let tableRows = [];

      function flushTable() {
        if (!inTable) return;
        inTable = false;
        if (tableRows.length < 2) { out.push(...tableRows.map(r => '<p>' + r + '</p>')); tableRows = []; return; }
        let html = '<table><thead><tr>';
        const headerCells = tableRows[0].split('|').map(c => c.trim()).filter(Boolean);
        headerCells.forEach(c => { html += '<th>' + inlineMarkdown(c) + '</th>'; });
        html += '</tr></thead><tbody>';
        for (let i = 2; i < tableRows.length; i++) {
          html += '<tr>';
          const cells = tableRows[i].split('|').map(c => c.trim()).filter(Boolean);
          cells.forEach(c => { html += '<td>' + inlineMarkdown(c) + '</td>'; });
          html += '</tr>';
        }
        html += '</tbody></table>';
        out.push(html);
        tableRows = [];
      }

      function flushList() {
        if (!inList) return;
        out.push(listType === 'ol' ? '</ol>' : '</ul>');
        inList = false;
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Skip if inside pre block (already handled)
        if (line.startsWith('<pre>') || line.startsWith('</pre>')) { out.push(line); continue; }

        // Table rows
        if (line.match(/^\\|.*\\|\\s*$/)) {
          flushList();
          if (!inTable) inTable = true;
          tableRows.push(line.slice(1, -1));
          continue;
        } else { flushTable(); }

        // Headers
        const hMatch = line.match(/^(#{1,6})\\s+(.+)$/);
        if (hMatch) { flushList(); const lvl = hMatch[1].length; out.push('<h' + lvl + '>' + inlineMarkdown(hMatch[2]) + '</h' + lvl + '>'); continue; }

        // HR
        if (line.match(/^([-*_]\\s*){3,}$/)) { flushList(); out.push('<hr>'); continue; }

        // Unordered list
        const ulMatch = line.match(/^\\s*[-*+]\\s+(.+)$/);
        if (ulMatch) {
          if (!inList || listType !== 'ul') { flushList(); out.push('<ul>'); inList = true; listType = 'ul'; }
          out.push('<li>' + inlineMarkdown(ulMatch[1]) + '</li>');
          continue;
        }

        // Ordered list
        const olMatch = line.match(/^\\s*\\d+\\.\\s+(.+)$/);
        if (olMatch) {
          if (!inList || listType !== 'ol') { flushList(); out.push('<ol>'); inList = true; listType = 'ol'; }
          out.push('<li>' + inlineMarkdown(olMatch[1]) + '</li>');
          continue;
        }

        flushList();

        // Blockquote
        if (line.startsWith('> ')) { out.push('<blockquote>' + inlineMarkdown(line.slice(2)) + '</blockquote>'); continue; }

        // Blank line
        if (line.trim() === '') { out.push(''); continue; }

        // Paragraph
        out.push('<p>' + inlineMarkdown(line) + '</p>');
      }
      flushList();
      flushTable();

      return out.join('\\n');
    }

    function inlineMarkdown(text) {
      // Inline code
      text = text.replace(/\\x60([^\\x60]+?)\\x60/g, '<code>$1</code>');
      // Bold + italic
      text = text.replace(/\\*\\*\\*(.+?)\\*\\*\\*/g, '<strong><em>$1</em></strong>');
      // Bold
      text = text.replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>');
      text = text.replace(/__(.+?)__/g, '<strong>$1</strong>');
      // Italic
      text = text.replace(/\\*(.+?)\\*/g, '<em>$1</em>');
      text = text.replace(/_(.+?)_/g, '<em>$1</em>');
      // Links
      text = text.replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return text;
    }

    // ── Entry processing ──
    const byId = new Map();
    for (const e of entries) byId.set(e.id, e);

    // Build tool call lookup: toolCallId → {name, args}
    const toolCallMap = new Map();
    for (const e of entries) {
      if (e.type === 'message' && e.message.role === 'assistant' && Array.isArray(e.message.content)) {
        for (const block of e.message.content) {
          if (block.type === 'toolCall') toolCallMap.set(block.id, { name: block.name, args: block.arguments || {} });
        }
      }
    }

    // Build tool result lookup: toolCallId → result message
    const toolResultMap = new Map();
    for (const e of entries) {
      if (e.type === 'message' && e.message.role === 'toolResult' && e.message.toolCallId) {
        toolResultMap.set(e.message.toolCallId, e.message);
      }
    }

    // Walk path from root to leaf (last entry)
    function getPath() {
      if (entries.length === 0) return [];
      const leaf = entries[entries.length - 1];
      const path = [];
      let cur = leaf;
      while (cur) {
        path.unshift(cur);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return path;
    }

    // ── Stats ──
    function computeStats(entryList) {
      let userMsgs = 0, assistantMsgs = 0, toolCalls = 0, compactions = 0;
      for (const e of entryList) {
        if (e.type !== 'message') { if (e.type === 'compaction') compactions++; continue; }
        const msg = e.message;
        if (msg.role === 'user') userMsgs++;
        if (msg.role === 'assistant') {
          assistantMsgs++;
          if (Array.isArray(msg.content)) toolCalls += msg.content.filter(b => b.type === 'toolCall').length;
        }
      }
      return { userMsgs, assistantMsgs, toolCalls, compactions, total: entryList.length };
    }

    // ── Render header ──
    const path = getPath();
    const stats = computeStats(path);
    const expDate = new Date(exportDate).toLocaleString();

    const headerEl = document.getElementById('session-header');
    let headerHtml = '<div class="session-header"><h1>' + escapeHtml(title) + '</h1><div class="session-meta">';
    headerHtml += '<span><span class="stat-label">Exported</span>' + expDate + '</span>';
    if (header) headerHtml += '<span><span class="stat-label">Session</span>' + escapeHtml(header.id.slice(0,8)) + '</span>';
    headerHtml += '<span><span class="stat-label">Messages</span>' + stats.userMsgs + ' user, ' + stats.assistantMsgs + ' assistant</span>';
    if (stats.toolCalls > 0) headerHtml += '<span><span class="stat-label">Tool calls</span>' + stats.toolCalls + '</span>';
    if (stats.compactions > 0) headerHtml += '<span><span class="stat-label">Compactions</span>' + stats.compactions + '</span>';
    headerHtml += '</div></div>';
    headerEl.innerHTML = headerHtml;

    // ── Render messages ──
    const messagesEl = document.getElementById('messages');

    function extractText(content) {
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.filter(b => b.type === 'text').map(b => b.text).join('\\n');
      return '';
    }

    function formatTime(ts) {
      if (!ts) return '';
      const d = typeof ts === 'number' ? new Date(ts) : new Date(ts);
      return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    }

    function renderToolCallHtml(block) {
      const result = toolResultMap.get(block.id);
      const isError = result?.isError || false;
      const statusClass = result ? (isError ? 'error' : 'success') : '';
      const statusLabel = result ? (isError ? 'Error' : 'OK') : 'Pending';
      const args = block.arguments || {};
      const name = block.name || 'tool';

      // Build summary text
      let summary = '';
      if (name === 'query_database' || name === 'execute_query') {
        summary = (args.query || args.sql || '').replace(/\\n/g, ' ').slice(0, 80);
      } else if (name === 'search_orders' || name === 'search_customers' || name === 'search_designs') {
        summary = args.query || args.search || '';
      } else if (name === 'create_task' || name === 'create_order') {
        summary = args.title || args.description || JSON.stringify(args).slice(0,60);
      } else {
        const keys = Object.keys(args);
        summary = keys.length > 0 ? keys.map(k => k + '=' + JSON.stringify(args[k]).slice(0,30)).join(', ').slice(0,80) : '';
      }

      // Result text
      let resultText = '';
      if (result) {
        const content = result.content;
        if (typeof content === 'string') resultText = content;
        else if (Array.isArray(content)) resultText = content.filter(b => b.type === 'text').map(b => b.text).join('\\n');
      }

      let html = '<div class="tool-group" onclick="this.classList.toggle(\\'open\\')">';
      html += '<div class="tool-header">';
      html += '<span class="tool-chevron">▶</span>';
      html += '<span class="tool-name">' + escapeHtml(name) + '</span>';
      if (summary) html += '<span class="tool-summary">' + escapeHtml(summary) + '</span>';
      if (result) html += '<span class="tool-status ' + statusClass + '">' + statusLabel + '</span>';
      html += '</div>';
      html += '<div class="tool-body">';
      html += '<div><span class="label">Arguments:</span>\\n' + escapeHtml(JSON.stringify(args, null, 2)) + '</div>';
      if (resultText) {
        html += '\\n<div style="margin-top:0.5em"><span class="label">Result:</span>\\n' + escapeHtml(resultText.length > 2000 ? resultText.slice(0,2000) + '\\n... (' + resultText.length + ' chars total)' : resultText) + '</div>';
      }
      html += '</div></div>';
      return html;
    }

    let html = '';

    for (const entry of path) {
      if (entry.type === 'message') {
        const msg = entry.message;
        const time = formatTime(msg.timestamp || entry.timestamp);

        if (msg.role === 'user') {
          const text = extractText(msg.content);
          html += '<div class="msg msg-user">';
          html += '<div class="msg-role">You' + (time ? ' <span class="msg-time">' + time + '</span>' : '') + '</div>';
          html += '<div class="msg-body md">' + renderMarkdown(text) + '</div>';
          html += '</div>';
        }

        else if (msg.role === 'assistant') {
          const content = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: typeof msg.content === 'string' ? msg.content : '' }];
          const textBlocks = content.filter(b => b.type === 'text' && b.text && b.text.trim());
          const toolCalls = content.filter(b => b.type === 'toolCall');

          html += '<div class="msg msg-assistant">';
          html += '<div class="msg-role">Assistant' + (time ? ' <span class="msg-time">' + time + '</span>' : '') + '</div>';

          if (textBlocks.length > 0) {
            html += '<div class="msg-body md">' + textBlocks.map(b => renderMarkdown(b.text)).join('') + '</div>';
          }

          if (toolCalls.length > 0) {
            for (const tc of toolCalls) html += renderToolCallHtml(tc);
          }

          html += '</div>';
        }

        // toolResult entries are rendered inline with their toolCall above
      }

      else if (entry.type === 'compaction') {
        const summary = entry.summary || '';
        const preview = summary.length > 120 ? summary.slice(0,120) + '...' : summary;
        html += '<div class="entry-compaction" onclick="this.classList.toggle(\\'open\\')">';
        html += '<div class="entry-label">Compaction</div>';
        html += '<div class="entry-preview">Compacted ' + (entry.tokensBefore ? entry.tokensBefore.toLocaleString() + ' tokens' : 'older messages') + ' — click to expand</div>';
        html += '<div class="entry-full md">' + renderMarkdown(summary) + '</div>';
        html += '</div>';
      }

      else if (entry.type === 'branch_summary') {
        html += '<div class="entry-branch">';
        html += '<div class="entry-label">Branch Summary</div>';
        html += '<div class="md">' + renderMarkdown(entry.summary || '') + '</div>';
        html += '</div>';
      }

      else if (entry.type === 'model_change') {
        html += '<div class="entry-model-change">Switched to <strong>' + escapeHtml(entry.provider + '/' + entry.modelId) + '</strong></div>';
      }
    }

    messagesEl.innerHTML = html;

    // ── Footer ──
    document.getElementById('footer').textContent = 'Exported from Aimbroidery · ' + expDate;

  })();
  </script>
</body>
</html>`;
