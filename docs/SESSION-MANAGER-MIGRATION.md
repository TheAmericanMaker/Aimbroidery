# AI Conversation Migration: SQL → pi-coding-agent SessionManager

**Date:** April 2026
**Status:** All 4 phases implemented (settings wiring, JSONL sessions, compaction, branch/export UI)
**Depends on:** `@mariozechner/pi-agent-core` (types), `@tauri-apps/plugin-fs` (I/O)

---

## Problem Statement

The current AI chat system has three significant gaps:

1. **Conversation resume is cosmetic.** When a user selects a past conversation, `loadConversation()` loads messages from SQL for display but sets `agentRef.current = null`. The next `getOrCreateAgent()` creates a fresh agent with empty history. The AI has no memory of prior turns — it starts from scratch every time. The user sees old messages but the model doesn't.

2. **No context management.** Long conversations grow unbounded until they hit the model's context window, at which point the agent either errors or silently loses early context. There's no compaction, summarization, or token budgeting beyond a simple truncation in `transformContext`.

3. **Settings don't reach the model.** The user can configure `ai_temperature` and `ai_max_tokens` in Settings, but neither value is passed to the pi-ai `StreamOptions`. Temperature is read from the DB (`agentFactory.ts` line 69-70) then discarded. Max tokens is stored but never read at all. The `Model.maxTokens` field is hardcoded per provider.

Additionally, there's no conversation branching (try a different approach without losing the current one), no session export, and no way to audit what the AI actually saw at each turn.

---

## Target State

Replace the SQL-based conversation storage (`ai_conversations` + `ai_messages` tables, `aiRepository.ts`) with pi-coding-agent's `SessionManager`. This gives us:

- **True conversation resume** — SessionManager replays the full message tree including tool calls, thinking blocks, and compaction summaries. The agent sees everything the user sees.
- **Auto-compaction** — When context exceeds a configurable threshold, older messages are summarized and replaced with a compact summary. Full history stays in the JSONL file for replay/export.
- **Branching** — Jump to any prior point in the conversation and continue from there. Old branches preserved.
- **HTML export** — One function call produces a self-contained HTML file of the full session with tree navigation, syntax highlighting, and tool result rendering.
- **Rich message types** — Tool calls, tool results, thinking blocks, and custom messages are all first-class, not flattened to plain text strings.

---

## Current Architecture

### Conversation Storage

```
ai_conversations (SQL table)
├── id, title, entity_type, entity_id, user_id, created_at, updated_at
└── ai_messages (SQL table)
    ├── id, conversation_id, role (user|assistant|system), content (TEXT), model, created_at
    └── Flat list, no tree structure, no tool calls, no branching
```

**Repository:** `src/lib/repositories/aiRepository.ts` (88 lines)
- `createConversation()`, `addMessage()`, `getMessages()`, `getConversationsForEntity()`, `getRecentConversations()`, `deleteConversation()`

### Chat UI Flow

```
AIChat.tsx
├── loadConversation(id) → aiRepo.getMessages() → setMessages() → agentRef = null  ← BUG
├── handleSend()
│   ├── aiRepo.createConversation() (first message only)
│   ├── aiRepo.addMessage(convId, "user", text)
│   ├── getOrCreateAgent() → createBBAgent({ existingMessages: [] })  ← ALWAYS EMPTY
│   ├── agent.prompt(text)
│   ├── extractTextContent(lastAssistantMsg) → aiRepo.addMessage(convId, "assistant", text)
│   └── Streaming via agent.subscribe() → message_update events
└── startNewConversation() → clear all state
```

### Settings (AI-related)

| Setting | Stored | Read | Used |
|---------|--------|------|------|
| `ai_provider` | ✅ credentialVault | ✅ resolveModel() | ✅ selects provider |
| `ai_temperature` | ✅ credentialVault | ✅ resolveModel() line 69 | ❌ parsed then discarded |
| `ai_max_tokens` | ✅ credentialVault | ❌ never read | ❌ never used |
| `ai_ollama_endpoint` | ✅ credentialVault | ✅ resolveModel() | ✅ sets baseUrl |
| `ai_ollama_model` | ✅ credentialVault | ✅ resolveModel() | ✅ sets model ID |
| `ai_db_access` | ✅ settings table | ✅ AIChat line 427 | ✅ gates tool registration |

---

## Target Architecture

### Session Storage

```
{appDataDir}/ai-sessions/
├── general/
│   └── 2026-04-11T18_17_53.656Z_{uuid}.jsonl    ← general chat sessions
├── design--{id}/
│   └── 2026-04-11T19_00_00.000Z_{uuid}.jsonl    ← design-context sessions
├── order--{id}/
│   └── 2026-04-11T19_30_00.000Z_{uuid}.jsonl    ← order-context sessions
└── customer--{id}/
    └── ...
```

Each JSONL file is a complete session with tree-structured entries: header, messages (with tool calls and results), compaction entries, branch summaries, labels, and model changes.

### Entity Linking Strategy

Current system uses `entity_type` + `entity_id` columns in `ai_conversations` to associate chats with customers, orders, or designs. SessionManager doesn't have this concept.

**Approach:** Use the session directory structure to partition by entity. `SessionManager.list(cwd)` already scopes to a directory, so `SessionManager.list("design--42")` returns only sessions for design #42. The `cwd` parameter becomes our entity key.

For the "recent conversations" list in the chat sidebar, `SessionManager.listAll()` scans all subdirectories and returns sessions sorted by last modified.

### Conversation Index Table

Keep a lightweight SQL index for fast lookups without scanning JSONL files:

```sql
CREATE TABLE ai_session_index (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL UNIQUE,          -- UUID from SessionManager
  session_file TEXT NOT NULL,               -- relative path to JSONL
  entity_type TEXT,                         -- 'design', 'order', 'customer', or NULL
  entity_id INTEGER,
  title TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  message_count INTEGER DEFAULT 0,
  last_model TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

This is a cache — the JSONL files are the source of truth. The index is rebuilt on startup if missing.

---

## Migration Plan

### Phase 1: Wire Settings Through (standalone fix, no SessionManager needed)

Fix the temperature and max tokens settings that are stored but unused.

**File: `src/lib/ai/agentFactory.ts`**

In `resolveModel()`, read both settings and apply them:

```typescript
const tempStr = await settingsRepo.get("ai_temperature");
const temperature = tempStr ? parseFloat(tempStr) : undefined;

const maxTokensStr = await settingsRepo.get("ai_max_tokens");
const userMaxTokens = maxTokensStr ? parseInt(maxTokensStr, 10) : undefined;
```

In the Agent constructor, pass them via the `streamFn` wrapper or add to the `AgentLoopConfig`. The pi-ai `StreamOptions` interface accepts both:

```typescript
// In streamSimple call:
{ temperature, maxTokens: userMaxTokens ?? model.maxTokens, apiKey, signal }
```

**Approach:** Wrap `streamSimple` to inject settings:

```typescript
const wrappedStreamFn: StreamFn = (model, context, options) => {
  return streamSimple(model, context, {
    ...options,
    temperature,
    maxTokens: userMaxTokens ?? model.maxTokens,
  });
};

const agent = new Agent({
  ...
  streamFn: wrappedStreamFn,
});
```

**Estimated work:** 1-2 hours. Can ship independently.

### Phase 2: Add SessionManager (core migration)

**New file: `src/lib/ai/sessionBridge.ts`**

Bridge between shop-tools's UI and pi-coding-agent's SessionManager:

```typescript
import { SessionManager } from "@mariozechner/pi-coding-agent";

const SESSION_BASE_DIR = `${appDataDir}/ai-sessions`;

export function getSessionDir(entityType?: string, entityId?: number): string {
  if (entityType && entityId) return `${SESSION_BASE_DIR}/${entityType}--${entityId}`;
  return `${SESSION_BASE_DIR}/general`;
}

export async function createSession(entityType?: string, entityId?: number): Promise<SessionManager> {
  const dir = getSessionDir(entityType, entityId);
  return SessionManager.create(dir);
}

export async function resumeSession(sessionFile: string): Promise<SessionManager> {
  return SessionManager.open(sessionFile);
}

export async function listSessions(entityType?: string, entityId?: number): Promise<SessionInfo[]> {
  const dir = getSessionDir(entityType, entityId);
  return SessionManager.list(dir);
}

export async function listAllSessions(): Promise<SessionInfo[]> {
  return SessionManager.listAll(SESSION_BASE_DIR);
}
```

**Modified file: `src/lib/ai/agentFactory.ts`**

`createBBAgent` accepts a `SessionManager` instance and passes it to the Agent. Conversation history comes from the session file, not from a `messages` array.

**Modified file: `src/components/AIChat.tsx`**

Major refactor of the conversation lifecycle:

| Current | Target |
|---------|--------|
| `aiRepo.createConversation()` | `sessionBridge.createSession()` |
| `aiRepo.addMessage(id, role, text)` | `sessionManager.appendMessage(msg)` (automatic via Agent) |
| `aiRepo.getMessages(id)` → flat text list | `sessionManager.getEntries()` → rich message tree |
| `agentRef.current = null` on resume | Resume agent with full session context via `buildSessionContext()` |
| `extractTextContent()` to flatten | Render rich messages (tool calls, thinking, etc.) |

The key change: the Agent and SessionManager share the same message list. When the user resumes a conversation, `SessionManager.open(file)` loads the full tree, `buildSessionContext()` produces the message array for the LLM, and the Agent picks up exactly where it left off.

**Modified file: `src/lib/repositories/aiRepository.ts`**

Replaced with `sessionBridge.ts`. The old `ai_conversations` and `ai_messages` tables remain for migration purposes but are no longer written to.

**New migration in `src/lib/database.ts`:**

Add the `ai_session_index` table. Migrate existing conversations by converting `ai_messages` rows into JSONL session files. This is a one-time migration that runs on first launch after the update.

### Phase 3: Add Compaction

**Modified file: `src/lib/ai/agentFactory.ts`**

Enable auto-compaction by using pi-coding-agent's `shouldCompact()` + `compact()`:

```typescript
// After each agent turn, check if compaction is needed
if (shouldCompact(sessionManager, model.contextWindow)) {
  await compact(sessionManager, model, { keepRecentTokens: 20_000 });
}
```

**Settings:**

| Key | Default | Description |
|-----|---------|-------------|
| `ai_compaction_enabled` | `"true"` | Enable auto-compaction |
| `ai_compaction_keep_recent` | `"20000"` | Tokens to keep before compacting |

### Phase 4: UI Enhancements

Add buttons and features to the chat UI that map to SessionManager capabilities:

| Feature | UI Element | Implementation |
|---------|-----------|----------------|
| Branch | "Try different approach" button | `sessionManager.branch(entryId)` |
| Export | "Export as HTML" in conversation menu | `exportSessionToHtml(sessionManager)` |
| Fork | "Fork conversation" in menu | `SessionManager.forkFrom(file)` |
| Tree view | Branch navigator sidebar | `sessionManager.getTree()` → render |
| Compact | "Summarize old messages" button | `compact(sessionManager, model)` |
| Labels | Bookmark a message | `sessionManager.appendLabelChange(id, label)` |

---

## Data Migration

### One-Time SQL → JSONL Conversion

On first launch after update, detect if `ai_conversations` has rows and `ai-sessions/` directory is empty. If so:

```
For each ai_conversation:
  1. Create JSONL file in appropriate entity directory
  2. Write SessionHeader entry
  3. For each ai_message (ordered by created_at):
     - Convert to SessionMessageEntry
     - role "user" → UserMessage { role: "user", content: text, timestamp }
     - role "assistant" → AssistantMessage { role: "assistant", content: [{ type: "text", text }], timestamp }
     - role "system" → skip (system prompts aren't stored in sessions)
  4. Populate ai_session_index row
  5. Mark conversation as migrated (add migrated_at column)
```

Tool calls from old conversations are lost (they were flattened to text). This is acceptable — old conversations preserve their text content but not their tool execution history.

### Rollback

If something goes wrong, the old SQL tables are untouched. A feature flag `ai_use_session_manager` (default `"false"` initially, flip to `"true"` after testing) controls which storage path is used. Both can coexist during migration.

---

## Settings Integration

### Temperature

Currently: `resolveModel()` reads `ai_temperature` (line 69-70) then discards it.

Fix: Pass through the wrapped `streamFn` (Phase 1). The pi-ai `StreamOptions.temperature` field is respected by all providers.

Valid range: 0.0 (deterministic) to 2.0 (creative). Default: provider-specific (typically 1.0). For a shop assistant, 0.3-0.7 is the sweet spot — creative enough for research tasks, predictable enough for data operations.

### Max Response Tokens

Currently: `ai_max_tokens` is stored in settings, never read. `Model.maxTokens` is hardcoded per provider (8192 for Anthropic/Ollama, 16384 for OpenAI, 4096 for shop-tools).

Fix: Read `ai_max_tokens` from settings, use it as `StreamOptions.maxTokens` in the wrapped `streamFn`. Fall back to `Model.maxTokens` if not set.

This caps the response length per turn, not the context window. A user might set this to 2048 if they want shorter responses, or leave it unset for the model's default.

### Settings UI Update

The Settings page AI section already has inputs for these. They just need to actually take effect. No UI changes needed beyond possibly adding a tooltip explaining what each setting does:

- **Temperature:** "Lower = more predictable responses. Higher = more creative. Default varies by model."
- **Max response tokens:** "Maximum length of each AI response. Leave blank for model default."

---

## Files Changed

| File | Change | Phase |
|------|--------|-------|
| `src/lib/ai/agentFactory.ts` | Wrap streamFn with temperature/maxTokens | 1 |
| `src/lib/ai/sessionBridge.ts` | **New** — SessionManager bridge | 2 |
| `src/components/AIChat.tsx` | Replace aiRepo calls with sessionBridge | 2 |
| `src/lib/repositories/aiRepository.ts` | Deprecated (keep for migration) | 2 |
| `src/lib/database.ts` | Add ai_session_index table, migration logic | 2 |
| `src/lib/ai/agentFactory.ts` | Accept SessionManager, enable compaction | 3 |
| `src/components/AIChat.tsx` | Branch/export/tree buttons | 4 |
| `package.json` | Add `@mariozechner/pi-coding-agent` dependency | 2 |

---

## Risk Assessment

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| JSONL files grow large | Medium | Compaction keeps active context small; old entries stay on disk but aren't loaded into memory |
| pi-coding-agent API changes | Low | Pin version; SDK is stable (0.65+) |
| Migration corrupts old conversations | Low | Old SQL tables are read-only during migration; feature flag for rollback |
| Tauri file access conflicts | Low | JSONL is append-only; no concurrent writes in single-user mode |
| Multi-workstation (PostgreSQL) sessions | Medium | JSONL files are local; for LAN mode, sessions stay per-workstation (acceptable — AI conversations are per-user anyway) |

---

## Open Questions

1. **Should the evaluator also use SessionManager context?** The evaluator currently gets conversation context via `buildEvaluatorContext()`. With SessionManager, it could get richer context from `buildSessionContext()`. Deferred to Phase 3.

2. **Task runner sessions.** The background task runner (`taskRunner.ts`) creates ad-hoc agent instances for AI tasks. Should these get sessions too? Probably yes for auditability, but could be Phase 4.

3. **Session cleanup policy.** JSONL files accumulate. Options: auto-delete sessions older than N days, manual cleanup in settings, or let the user manage their own AppData. Recommend manual cleanup initially.

4. **Offline compaction model.** Compaction requires an LLM call to summarize. If the user is offline (Ollama down), compaction should be deferred, not block the conversation.
