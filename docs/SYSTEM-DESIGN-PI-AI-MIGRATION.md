# System Design: AI Layer Migration to pi-ai + pi-agent-core

**Date:** 2026-04-08
**Status:** Proposed
**Author:** Project maintainers
**Relates to:** ADR-001-TUI-vs-GUI.md (action items 2–4)

---

## 1. Goal

Replace shop-tools's hand-rolled AI provider layer and tool-calling loop with `@mariozechner/pi-ai` and `@mariozechner/pi-agent-core`. Redesign the write confirmation flow to use `agent.continue()`, enabling multi-step write workflows that survive human-in-the-loop pauses.

**Non-goals:** Changing the 22 skill implementations (business logic stays), changing the React UI beyond the AIChat component, or adding new AI features.

---

## 2. Current Architecture

```
AIChat.tsx
  │
  ├─ getProvider()  ──────────────── index.ts
  │   └─ reads settings/vault          ├─ anthropic.ts  (354 lines, hand-rolled HTTP)
  │                                    ├─ ollama.ts     (538 lines, hand-rolled HTTP)
  │                                    ├─ openai.ts     (~300 lines, hand-rolled HTTP)
  │                                    └─ shop-tools.ts (~250 lines, hand-rolled HTTP)
  │
  ├─ buildGeneralContext() ────────── context.ts  (unchanged)
  │
  ├─ chatWithSkills() ────────────── toolLoop.ts  (354 lines)
  │   ├─ registerAllSkills()
  │   ├─ getToolDefinitions(dbAccess, role)  ── skills/registry.ts
  │   ├─ truncateMessages()
  │   └─ for round in 1..maxRounds:
  │       ├─ provider.chatWithTools(messages, tools, systemPrompt)
  │       ├─ for each toolCall:
  │       │   ├─ if writeSkill → buildAction() → evaluateWriteAction() → pendingActions[]
  │       │   └─ else → executeSkill()
  │       └─ if pendingActions → exit loop
  │
  ├─ provider.chatStream() ────────── anthropic.ts / ollama.ts (SSE parsing)
  │
  └─ executeConfirmedSkill() ──────── skills/registry.ts (called on user confirm)
```

**Files deleted by this migration:**

| File | Lines | Reason |
|---|---|---|
| `anthropic.ts` | 354 | Replaced by pi-ai Anthropic provider |
| `ollama.ts` (chat provider section) | ~320 | Replaced by pi-ai Ollama provider |
| `openai.ts` | ~300 | Replaced by pi-ai OpenAI provider |
| `shop-tools.ts` | ~250 | Replaced by pi-ai OpenAI-compatible custom endpoint |
| `toolLoop.ts` | 354 | Replaced by pi-agent-core `agentLoop` |
| `retry.ts` (fetchWithRetry) | 63 | Replaced by pi-ai's internal retry |
| `types.ts` | 83 | Replaced by pi-ai/pi-agent-core types |
| **Total deleted** | **~1,724** | |

**Files kept (with modifications):**

| File | Change |
|---|---|
| `index.ts` | Rewritten: constructs pi-ai provider via `getModel()` instead of hand-rolled constructors |
| `context.ts` | Untouched (pure string builders, no provider dependency) |
| `evaluator.ts` | Minor: calls pi-ai's chat API instead of `provider.chat()` |
| `skills/types.ts` | Minor: `SkillDefinition.parameters` uses TypeBox instead of hand-rolled JSON |
| `skills/registry.ts` | Minor: `getToolDefinitions()` returns `AgentTool[]` instead of `AITool[]` |
| `skills/*.ts` (22 files) | Mechanical: schema migration to TypeBox, execute signature unchanged |
| `retry.ts` (estimateTokens only) | Keep the token estimation functions; delete fetchWithRetry |

---

## 3. Proposed Architecture

```
AIChat.tsx
  │
  ├─ createBBAgent() ─────────────── agentFactory.ts  (NEW, ~80 lines)
  │   ├─ resolveProvider()                Reads settings/vault, calls pi-ai getModel()
  │   ├─ loadSkillsAsTools()              Converts SkillDefinitions → AgentTool[]
  │   ├─ Sets agent.beforeToolCall        Write confirmation interception
  │   └─ Returns Agent instance
  │
  ├─ buildGeneralContext() ────────── context.ts  (unchanged)
  │
  ├─ agent.prompt(userMessage) ────── pi-agent-core Agent
  │   │
  │   ├─ agent subscribes to events ── AIChat handles:
  │   │   ├─ message_update (text_delta) → setStreamingText(prev + delta)
  │   │   ├─ tool_execution_start       → setToolSteps(add running)
  │   │   ├─ tool_execution_end         → setToolSteps(mark done)
  │   │   └─ agent_end                  → setLoading(false)
  │   │
  │   └─ beforeToolCall hook fires for write skills:
  │       ├─ buildAction() → WriteActionPayload
  │       ├─ evaluateWriteAction()
  │       ├─ Store in pendingActionsRef
  │       └─ return { block: true, reason: "[CONFIRMATION_REQUIRED] ..." }
  │
  ├─ Agent loop ends naturally ────── Model generates explanation text
  │   └─ React renders ActionPreviewCard from pendingActionsRef
  │
  └─ User clicks Confirm:
      ├─ executeConfirmedSkill() ──── writes to DB
      ├─ Inject result into agent messages
      └─ agent.continue() ─────────── Agent resumes, can call next tool
```

---

## 4. Component Design

### 4.1 agentFactory.ts (NEW)

This is the central integration point. It replaces `index.ts` (provider creation) and `toolLoop.ts` (orchestration) with a single factory that produces a configured `Agent` instance.

```
┌─────────────────────────────────────────────────────────┐
│  agentFactory.ts                                         │
│                                                          │
│  createBBAgent(options: BBAgentOptions): Agent            │
│                                                          │
│  Options:                                                │
│  ├─ systemPrompt: string        (from context.ts)        │
│  ├─ dbAccessEnabled: boolean                             │
│  ├─ userRole: UserRole                                   │
│  ├─ onToolStart: (name) => void  (UI callback)           │
│  ├─ onToolEnd: (name, result) => void                    │
│  ├─ onPendingAction: (action) => void                    │
│  └─ existingMessages?: AgentMessage[]  (conversation)    │
│                                                          │
│  Internal:                                               │
│  ├─ resolveProvider()                                    │
│  │   ├─ Read ai_provider from settingsRepo               │
│  │   ├─ Read API key from credentialVault                │
│  │   ├─ Read model, temperature, maxTokens from settings │
│  │   └─ Return pi-ai model via getModel(provider, model) │
│  │                                                       │
│  ├─ loadSkillsAsTools(dbAccessEnabled, userRole)         │
│  │   ├─ registerAllSkills()                              │
│  │   ├─ getAvailableSkills() with RBAC filter            │
│  │   └─ Map SkillDefinition → AgentTool                  │
│  │       ├─ name, description from skill                 │
│  │       ├─ parameters: TypeBox schema                   │
│  │       └─ execute: skill.execute()                     │
│  │                                                       │
│  ├─ configureWriteConfirmation(agent)                    │
│  │   └─ Sets agent.beforeToolCall = async (ctx) => {     │
│  │       if (!skill.requiresConfirmation) return;        │
│  │       payload = await buildSkillAction(name, args);   │
│  │       evaluation = await evaluateWriteAction(...);    │
│  │       if (evaluation has issues) add warning fields;  │
│  │       onPendingAction(payload);                       │
│  │       return {                                        │
│  │         block: true,                                  │
│  │         reason: `[CONFIRMATION_REQUIRED] ${summary}.  │
│  │           The user must confirm before this executes.` │
│  │       };                                              │
│  │   }                                                   │
│  │                                                       │
│  └─ Returns configured Agent instance                    │
└─────────────────────────────────────────────────────────┘
```

### 4.2 shop-tools proxy as pi-ai custom provider

The optional hosted AI proxy (configured via `ai_hosted_endpoint`; not part of this repository) uses Anthropic message format as its API contract. Pi-ai's core is extensible by design — custom providers are a first-class concept. Three approaches in order of preference:

**Approach A: Built-in Anthropic with custom base URL (try first)**
```
getModel("anthropic", modelName, {
  baseUrl: hostedEndpoint, // from the ai_hosted_endpoint setting; no default
  apiKey: licenseKey,
  headers: { "x-quality": qualityPreference }
})
```

**Approach B: Custom pi-ai provider extension (if A doesn't fit)**
Write a small provider extension (~30–50 lines) that speaks the shop-tools API contract natively. Pi-ai's provider system is designed for exactly this — register a custom provider that handles authentication (license key), quality routing (`x-quality` header), and Anthropic-format messages. This is the fallback, not a compromise.

**Approach C: Not needed, but noted — keep shop-tools.ts as shim**
Ruled out. The whole point is to delete hand-rolled HTTP providers. If A or B works (and one will), `shop-tools.ts` is deleted entirely.

**Resolution:** Pi-ai's extensibility eliminates this as a risk. Either the built-in Anthropic provider accepts a custom base URL, or we write a small extension. Either way, `shop-tools.ts` is deleted.

### 4.3 Ollama model management (unchanged)

The Ollama management functions — `checkOllamaServer()`, `listOllamaModels()`, `pullOllamaModel()`, `deleteOllamaModel()`, `checkModelToolSupport()` — are HTTP calls against the Ollama management API, completely separate from the chat provider. They stay in `ollama.ts` (renamed to `ollamaManagement.ts`) and are imported only by the Settings page. Pi-ai does not touch these.

### 4.4 Skill schema migration (TypeBox)

Each skill's `parameters` field changes from hand-rolled JSON schema to TypeBox:

**Before:**
```typescript
const lookupCustomer: SkillDefinition = {
  name: "lookup_customer",
  parameters: {
    type: "object",
    properties: {
      search_term: {
        type: "string",
        description: "Customer name, email, or phone to search for",
      },
    },
    required: ["search_term"],
  },
  execute: async (params) => { ... }
};
```

**After:**
```typescript
import { Type, type Static } from "@sinclair/typebox";

const LookupCustomerParams = Type.Object({
  search_term: Type.String({ description: "Customer name, email, or phone to search for" }),
});

const lookupCustomer: AgentTool<Static<typeof LookupCustomerParams>> = {
  name: "lookup_customer",
  label: "Look up customer",
  description: "Search for a customer by name, email, or phone",
  parameters: LookupCustomerParams,
  execute: async (args, update) => {
    // args is now typed: args.search_term is string
    // update callback can emit partial results (optional)
    return { content: [{ type: "text", text: resultString }] };
  },
};
```

The `execute` return type changes from `string` to `AgentToolResult`. A thin wrapper handles this:

```typescript
function wrapSkillExecute(
  skillExecute: (params: Record<string, unknown>) => Promise<string>
): AgentTool["execute"] {
  return async (args, update) => {
    const result = await skillExecute(args);
    return { content: [{ type: "text", text: result }] };
  };
}
```

This wrapper is applied in `loadSkillsAsTools()`, meaning the 22 skill `execute()` functions can stay as `Promise<string>` during migration. TypeBox schemas are the only per-skill change.

---

## 5. The New Write Confirmation Flow

This is the most significant design change. The current flow exits the loop on any write skill. The new flow pauses the agent, lets the user confirm, then resumes — enabling multi-step write workflows.

### 5.1 Sequence diagram

```
User: "Create an order for Smith (50 polos) and invoice it"

  AIChat                  Agent               beforeToolCall         React UI
    │                       │                       │                    │
    ├── agent.prompt() ────►│                       │                    │
    │                       ├── LLM call ──────────►│                    │
    │                       │   (model calls        │                    │
    │                       │    create_order)       │                    │
    │                       │                       │                    │
    │                       ├── beforeToolCall ────►│                    │
    │                       │                       ├─ buildAction()     │
    │                       │                       ├─ evaluateWrite()   │
    │                       │                       ├─ onPendingAction() ─────────►│
    │                       │                       │                    │  render
    │                       │◄── { block: true } ──┤                    │  ActionPreviewCard
    │                       │                       │                    │
    │                       ├── LLM gets blocked    │                    │
    │                       │   result, generates   │                    │
    │                       │   explanation text     │                    │
    │                       │                       │                    │
    │◄── agent_end ────────┤                       │                    │
    │                       │                       │                    │
    │   (agent is idle,     │                       │                    │
    │    waiting)            │                       │                    │
    │                       │                       │                    │
    │                       │                       │           User clicks
    │                       │                       │           [Confirm]
    │                       │                       │                    │
    │◄──────────────────────────────────────────────────────────────────┤
    │                       │                       │                    │
    ├─ executeConfirmedSkill() ── writes to DB                          │
    │   result: "Order 2026-0042 created (ID: 123)"                     │
    │                       │                       │                    │
    ├─ agent.state.messages.push(confirmationResult)                    │
    ├── agent.continue() ──►│                       │                    │
    │                       │                       │                    │
    │                       ├── LLM sees result,    │                    │
    │                       │   now calls            │                    │
    │                       │   create_invoice       │                    │
    │                       │                       │                    │
    │                       ├── beforeToolCall ────►│                    │
    │                       │                       ├─ (same flow)       │
    │                       │                       ├─ onPendingAction() ─────────►│
    │                       │                       │                    │  render
    │◄── agent_end ────────┤                       │                    │  2nd card
    │                       │                       │                    │
    │                       │                       │           User clicks
    │                       │                       │           [Confirm]
    │                       │                       │                    │
    ├─ executeConfirmedSkill() ── writes to DB                          │
    ├─ agent.state.messages.push(confirmationResult)                    │
    ├── agent.continue() ──►│                       │                    │
    │                       │                       │                    │
    │                       ├── LLM: "Done! Order   │                    │
    │                       │   created and invoice  │                    │
    │                       │   generated."          │                    │
    │◄── agent_end ────────┤                       │                    │
```

### 5.2 State machine

```
                  agent.prompt()
    IDLE ──────────────────────────► RUNNING
     ▲                                  │
     │                                  ├── read tool call
     │                                  │   → execute immediately
     │                                  │   → continue loop
     │                                  │
     │                                  ├── write tool call
     │                                  │   → beforeToolCall blocks
     │                                  │   → model generates explanation
     │                                  │   → agent_end fires
     │                                  ▼
     │                            AWAITING_CONFIRMATION
     │                                  │
     │              ┌───────────────────┤
     │              │                   │
     │         User cancels        User confirms
     │              │                   │
     │              │              executeConfirmedSkill()
     │              │              inject result into messages
     │              │              agent.continue()
     │              │                   │
     │              ▼                   ▼
     └────────── IDLE ◄──────────── RUNNING
                                    (may hit another
                                     write tool → repeat)
```

### 5.3 Agent lifecycle management

The `Agent` instance is **per-conversation**, not per-message. It persists across messages in the same chat session.

```typescript
// In AIChat.tsx:
const agentRef = useRef<Agent | null>(null);

// On first message or when settings change:
agentRef.current = await createBBAgent({
  systemPrompt: await buildGeneralContext(),
  dbAccessEnabled,
  userRole,
  onToolStart: (name) => setToolSteps(prev => [...prev, { name, status: "running" }]),
  onToolEnd: (name, result) => setToolSteps(prev => prev.map(s => s.name === name ? { ...s, status: "done" } : s)),
  onPendingAction: (action) => setPendingActions(prev => [...prev, action]),
  existingMessages: savedMessages,  // restore from DB on mount
});

// On user send:
await agentRef.current.prompt(userMessage);

// On confirm:
const result = await executeConfirmedSkill(action.skillName, action.payload, userId);
agentRef.current.state.messages.push(
  makeToolResultMessage(action.toolCallId, result)
);
await agentRef.current.continue();
```

### 5.4 Injecting the confirmation result

When `beforeToolCall` blocks a write tool, pi-agent-core feeds the block reason back to the model as a tool result. After the user confirms and we execute the skill, we need the real result to reach the model on the next `continue()` call.

**Two approaches:**

**A. Replace the blocked result in message history (cleaner):**
Find the tool result message that contains the `[CONFIRMATION_REQUIRED]` text and replace its content with the real execution result. Then `agent.continue()` — the model sees the real outcome.

**B. Use a follow-up message (simpler):**
Don't touch the message history. Instead, call:
```typescript
agent.followUp({
  role: "user",
  content: `The user confirmed the action. Result: ${executionResult}`
});
await agent.continue();
```

The model sees the follow-up and knows the action succeeded.

**Recommendation: Approach B.** It's simpler, doesn't require mutating the message history, and the model handles the conversational flow naturally. Approach A is cleaner for the message history but adds complexity for no user-visible benefit.

---

## 6. Event Mapping

Pi-agent-core emits typed events via `agent.subscribe()`. Here's how they map to the current AIChat state updates:

| pi-agent-core event | Current AIChat mechanism | New implementation |
|---|---|---|
| `message_update` (text_delta) | `chatStream()` callback → `setStreamingText` | `agent.subscribe()` → `setStreamingText(prev + delta)` |
| `tool_execution_start` | `onToolExecution` callback | `agent.subscribe()` → `setToolSteps(add running)` |
| `tool_execution_end` | `onToolResult` callback | `agent.subscribe()` → `setToolSteps(mark done)` |
| `agent_end` | `chatWithSkills()` Promise resolves | `agent.subscribe()` → `setLoading(false)` |
| `message_end` | N/A (implicit) | Save completed message to DB via aiRepo |
| (write tool blocked) | `pendingActions[]` in return value | `onPendingAction` callback from `beforeToolCall` |

The streaming model changes from **pull** (AIChat calls `chatStream()` and receives chunks via callback) to **push** (Agent emits events, AIChat subscribes once). This is a cleaner pattern — the component doesn't need to know whether the provider supports streaming.

---

## 7. Migration Plan

### Phase 1: Install + skeleton (half day)

```bash
npm install @mariozechner/pi-ai @mariozechner/pi-agent-core @sinclair/typebox
```

Create `agentFactory.ts` with `resolveProvider()` only. Verify that pi-ai can connect to Anthropic and Ollama using the same API keys from the credential vault. Run a single `agent.prompt("hello")` from a test file.

**Checkpoint:** pi-ai connects to all 4 providers. Agent produces a text response.

### Phase 2: Skill migration (1 day)

Migrate all 22 skill schemas from hand-rolled JSON to TypeBox. Write `loadSkillsAsTools()` wrapper that converts `SkillDefinition` → `AgentTool`. Implement `wrapSkillExecute()` for the `string → AgentToolResult` return type adapter.

Keep `skills/types.ts` and `skills/registry.ts` as internal interfaces — the migration wrapper in `agentFactory.ts` translates at the boundary.

**Checkpoint:** Agent can call read skills (lookupCustomer, checkInventory) and get correct results. All existing tests pass (skills test their internal logic, not the provider layer).

### Phase 3: Write confirmation flow (1 day)

Implement `configureWriteConfirmation()` — the `beforeToolCall` hook that intercepts write skills. Wire `onPendingAction` callback to AIChat's `setPendingActions`. Implement the confirm → `executeConfirmedSkill()` → `agent.continue()` cycle using approach B (follow-up message).

Adapt AIChat's `handleConfirmAction` to call `agent.continue()` after injecting the result.

**Checkpoint:** "Create an order for Smith" → ActionPreviewCard renders → Confirm → order saved → agent generates summary. Then: "Create an order and invoice it" → two sequential confirmations → both succeed.

### Phase 4: Chat UI replacement with pi-web-ui (1 day)

Replace `AIChat.tsx` (642 lines) with a pi-web-ui `ChatPanel` web component. This replaces the hand-rolled chat UI, streaming callbacks, and conversation persistence in one step.

Steps:
1. Install `@mariozechner/pi-web-ui` alongside pi-ai and pi-agent-core
2. Define a custom `PendingActionMessage` type via TypeScript declaration merging — this is how ActionPreviewCard renders inside the ChatPanel
3. Configure ChatPanel: connect the `Agent` instance from `agentFactory.ts`, set theme to inherit shop-tools CSS custom properties
4. Wire the `beforeToolCall` → `onPendingAction` callback to emit a `PendingActionMessage` into the chat
5. Implement the Confirm/Cancel handlers: on confirm, call `executeConfirmedSkill()`, inject result, call `agent.continue()`
6. Verify context-specific chat behavior (design context, order context) still works via `buildDesignContext()` / `buildOrderContext()` passed to the agent's system prompt
7. Remove the manual aiRepo conversation save logic — pi-web-ui handles IndexedDB persistence

What stays outside pi-web-ui:
- `ActionPreviewCard` component (custom render for PendingActionMessage — shop-tools-specific UI)
- `context.ts` (domain-specific system prompt building)
- The Confirm/Cancel button handlers (business logic, not UI)

**Checkpoint:** Full chat experience works: streaming text, tool execution indicators, write confirmation cards, file attachment upload. Conversation history persists across app restarts via IndexedDB.

### Phase 5: Cleanup + delete (half day)

Delete `anthropic.ts`, `openai.ts`, `shop-tools.ts`, `toolLoop.ts`, `types.ts`. Rename `ollama.ts` → `ollamaManagement.ts` (keep only the management functions). Delete `fetchWithRetry` from `retry.ts` (keep `estimateTokens`). Update all imports.

**Checkpoint:** `grep -r "from.*anthropic\|from.*openai\|from.*shop-tools\|from.*toolLoop" src/` returns zero results. All tests pass. Build succeeds.

### Phase 6: Verify + edge cases (half day)

Test matrix:

| Scenario | Expected behavior |
|---|---|
| Ollama model without tool support | Agent falls back to plain chat, shows warning |
| Network error mid-tool-loop | Agent emits error event, AIChat shows partial results |
| User cancels pending action | Agent stays idle, no `continue()` called |
| Write action evaluation flags issues | Warning field appears on ActionPreviewCard |
| Max rounds exceeded | Agent ends with explanation; no infinite loop |
| Conversation restore from DB | `existingMessages` passed to agent constructor |
| Settings change mid-session | Destroy and recreate agent with new provider |
| shop-tools proxy provider | Custom Anthropic-compatible endpoint works |

---

## 8. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| pi-ai Anthropic provider uses different header for browser CORS | Medium | Blocks Anthropic in Tauri | Verify in Phase 1; fallback: configure custom headers in pi-ai options |
| shop-tools proxy doesn't match pi-ai's Anthropic client expectations | Low | Blocks shop-tools provider | Pi-ai is extensible by design — write a custom provider extension (~30–50 lines). Not a risk, just a path choice. |
| pi-agent-core's `block: true` result format confuses smaller Ollama models | Medium | Write confirmations don't work on local models | Test with llama3.2 in Phase 3; may need to customize block reason text |
| TypeBox adds bundle size | Low | Larger .msi installer | TypeBox is ~50KB minified; negligible vs. the existing React + Tauri bundle |
| pi-mono is single-author (bus factor 1) | Low | Dependency goes unmaintained | MIT license; vendorable. The provider layer is the easy part to fork if needed |
| `agent.continue()` after confirmation creates unexpected message ordering | Medium | Model gets confused about what happened | Test multi-step scenarios thoroughly in Phase 3 |

---

## 9. What This Unlocks (Beyond Parity)

Once the migration is done, these become low-effort additions:

**Free from pi-ai:**
- Token/cost tracking per conversation (useful for per-conversation usage reporting)
- Google Gemini, Mistral, Groq, xAI as provider options (settings dropdown update only)
- Cross-model handoff: start with fast local Ollama for lookups, escalate to Claude for complex analysis

**Free from pi-agent-core:**
- Parallel tool execution: `agent.toolExecution = "parallel"` — read skills that don't depend on each other run concurrently
- `afterToolCall` hooks for audit logging (skill name, args, result, timestamp → audit_log table)
- AbortSignal support: cancel a running AI request cleanly (currently not possible)
- Steering: interrupt a running agent with "stop, do this instead" without losing context

**Free from pi-web-ui (Phase 4 expansion):**
- File attachment support: PDF, DOCX, XLSX, PPTX, images with text extraction — users can attach invoices, design files, or screenshots to the AI chat
- Artifact rendering: sandboxed HTML, SVG, and Markdown previews inline in chat bubbles
- IndexedDB-backed session persistence (replaces manual aiRepo conversation saves)
- Model selection UI and thinking-level controls as composable components
- Theming via Tailwind v4 CSS custom properties — inherits shop-tools's existing light/dark/system theme

**Enabled by the new confirmation flow:**
- Multi-step write workflows ("create order, then invoice it, then email the customer")
- Batch operations with per-item confirmation ("create orders for all 5 customers in this list")

### 9.1 Broader pi-mono ecosystem — future integration points

These are **not part of this migration** but are noted for future planning:

| Package/Extension | What it does | shop-tools relevance | When |
|---|---|---|---|
| **pi-subagents** | Agent chaining: scout → planner → worker with parallel execution, file sharing between steps | Customer Finder prospect pipeline (searchProspects → findContact → draftOutreach) as a reusable chain | After migration; when prospect workflow is mature |
| **pi-studio** | Two-pane browser workspace: editor + response viewer with Markdown/LaTeX preview, annotation, PDF export | Power-user workflows: prompt templates for batch customer outreach, email draft editing alongside AI responses | If/when power-user workflows are added |
| **pi-mcp-adapter** | Token-efficient MCP bridge: lazy-load external tools without consuming context | External integrations (QuickBooks, ShipStation, Google Calendar) via MCP standard rather than custom skills | Integration phase |
| **pi-tui** | Terminal UI with differential rendering, Kitty image protocol | Read-only production status board on a shop wall monitor (additive, not replacement) | Low priority / future |
| **taskplane** | Multi-agent coding task orchestration with git worktrees | Not applicable — shop-tools has one AI assistant, not parallel coding agents | N/A |

---

## 10. Files Created / Modified / Deleted

| Action | Path | Notes |
|---|---|---|
| **CREATE** | `src/lib/ai/agentFactory.ts` | ~120 lines. Central integration point |
| **CREATE** | `src/lib/ai/toolAdapter.ts` | ~40 lines. `SkillDefinition` → `AgentTool` wrapper |
| **CREATE** | `src/components/PendingActionMessage.tsx` | ~60 lines. Custom message type for pi-web-ui ChatPanel |
| **CREATE** | `src/components/AIChatPanel.tsx` | ~100 lines. Pi-web-ui ChatPanel wrapper with shop-tools config |
| **MODIFY** | `src/lib/ai/index.ts` | Rewrite: re-exports from agentFactory, drops provider constructors |
| **MODIFY** | `src/lib/ai/evaluator.ts` | Minor: use pi-ai chat call instead of custom provider |
| **MODIFY** | `src/lib/ai/context.ts` | No change (pure string builders) |
| **MODIFY** | `src/lib/ai/skills/types.ts` | Add TypeBox parameter type; keep WriteActionPayload unchanged |
| **MODIFY** | `src/lib/ai/skills/registry.ts` | Returns both SkillDefinition[] and AgentTool[] |
| **MODIFY** | `src/lib/ai/skills/*.ts` (22 files) | Mechanical: schema → TypeBox |
| **RENAME** | `ollama.ts` → `ollamaManagement.ts` | Keep management functions only |
| **DELETE** | `src/components/AIChat.tsx` | 642 lines (replaced by pi-web-ui ChatPanel + AIChatPanel wrapper) |
| **DELETE** | `src/lib/ai/anthropic.ts` | 354 lines |
| **DELETE** | `src/lib/ai/openai.ts` | ~300 lines |
| **DELETE** | `src/lib/ai/shop-tools.ts` | ~250 lines |
| **DELETE** | `src/lib/ai/toolLoop.ts` | 354 lines |
| **DELETE** | `src/lib/ai/types.ts` | 83 lines (replaced by pi-ai types) |
| **MODIFY** | `src/lib/ai/retry.ts` | Delete fetchWithRetry; keep estimateTokens |

**Net: ~2,046 lines deleted, ~320 lines created, ~200 lines modified across 22 skill files.**

### New dependencies

```json
{
  "@mariozechner/pi-ai": "latest",
  "@mariozechner/pi-agent-core": "latest",
  "@mariozechner/pi-web-ui": "latest",
  "@sinclair/typebox": "latest"
}
```

---

*This design document is a living spec. Update as the spike in Phase 1 reveals integration details about pi-ai's provider configuration.*
