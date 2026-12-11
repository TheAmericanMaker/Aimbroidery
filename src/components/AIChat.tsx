import { useState, useEffect, useRef, useCallback } from "react";
import {
  Send,
  Loader2,
  Trash2,
  Plus,
  CheckCircle2,
  Wrench,
  AlertCircle,
  Info,
  Copy,
  Check,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  History,
  Sparkles,
  MessageSquare,
  FolderOpen,
  Download,
  GitBranch,
  ShieldAlert,
  ArrowUpCircle,
  CreditCard,
} from "lucide-react";
import type { Agent, AgentEvent, AgentMessage } from "@mariozechner/pi-agent-core";
import { createBBAgent, SKILL_LABELS } from "../lib/ai";
import {
  buildGeneralContext,
  buildDesignContext,
  buildOrderContext,
} from "../lib/ai/context";
import type { PendingAction } from "../lib/ai/skills/types";
import { executeConfirmedSkill } from "../lib/ai/skills";
import { openDocumentsFolder } from "../lib/ai/skills/manageFiles";
import { sanitizeAiMarkdown } from "../lib/htmlSanitization";
import { aiRepo, settingsRepo, sessionIndexRepo } from "../lib/repositories";
import { debugLog } from "../lib/debugLogger";
import type {
  AIConversation,
  AIMessage,
} from "../lib/repositories/aiRepository";
import * as sessionBridge from "../lib/ai/sessionBridge";
import type { SessionInfo, SessionEntry } from "../lib/ai/sessionBridge";
import { compactIfNeeded, loadCompactionSettings } from "../lib/ai/compaction";
import { resolveModelWithSettings, resolveApiKey } from "../lib/ai/agentFactory";
import type { UserRole } from "../lib/permissions";
import { Link } from "react-router-dom";
import { useAppStore } from "../lib/store";
import { formatTokenCount, getPortalCreditsUrl } from "../lib/ai/budgetSync";
import { getAccountPortalUrl } from "../lib/cloudAuthClient";

// ---------------------------------------------------------------------------
// Props & helpers
// ---------------------------------------------------------------------------

interface AIChatProps {
  entityType?: string | null;
  entityId?: number | null;
  onClose?: () => void;
}

interface ToolStepUI {
  name: string;
  status: "running" | "done";
}

// ---------------------------------------------------------------------------
// Simple markdown renderer (no external deps)
// ---------------------------------------------------------------------------

/**
 * Lightweight markdown → HTML renderer for AI assistant messages.
 *
 * Strategy: extract block-level elements (code blocks, tables) first into
 * placeholders so inline transforms don't mangle them, then re-inject.
 */
function renderMarkdown(text: string): string {
  // Phase 1 — extract fenced code blocks into placeholders
  const blocks: string[] = [];
  let working = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const escaped = code.trim()
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const label = lang ? `<div class="ai-code-lang">${lang}</div>` : "";
    blocks.push(`${label}<pre class="ai-code-block"><code>${escaped}</code></pre>`);
    return `\x00BLOCK${blocks.length - 1}\x00`;
  });

  // Phase 2 — extract tables (lines with |) into placeholders
  working = working.replace(
    /((?:^\|.+\|[ \t]*\n?)+)/gm,
    (tableBlock) => {
      const rows = tableBlock.trim().split("\n").filter((r) => r.trim());
      // Drop separator rows (| --- | --- |)
      const dataRows = rows.filter((r) => !/^\|[\s\-:|]+\|$/.test(r));
      if (dataRows.length === 0) return tableBlock;

      const parseRow = (row: string) =>
        row.split("|").slice(1, -1).map((c) => c.trim());

      let html = '<div class="ai-table-wrap"><table class="ai-table">';

      // First data row is the header
      const headerCells = parseRow(dataRows[0]);
      html += "<thead><tr>";
      for (const cell of headerCells) html += `<th>${escapeInline(cell)}</th>`;
      html += "</tr></thead>";

      // Remaining rows
      if (dataRows.length > 1) {
        html += "<tbody>";
        for (let i = 1; i < dataRows.length; i++) {
          const cells = parseRow(dataRows[i]);
          html += "<tr>";
          for (const cell of cells) html += `<td>${escapeInline(cell)}</td>`;
          html += "</tr>";
        }
        html += "</tbody>";
      }

      html += "</table></div>";
      blocks.push(html);
      return `\x00BLOCK${blocks.length - 1}\x00`;
    }
  );

  // Phase 3 — escape HTML in remaining text
  working = working
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // Phase 4 — inline transforms
  working = working
    // Inline code
    .replace(/`([^`]+)`/g, '<code class="ai-inline-code">$1</code>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    // Italic (single * not preceded/followed by space to avoid false positives)
    .replace(/(?<!\w)\*([^\s*].*?[^\s*]?)\*(?!\w)/g, "<em>$1</em>")
    // Bullet lists
    .replace(/^[\-\*] (.+)/gm, '<li class="ai-li">$1</li>')
    // Numbered lists
    .replace(/^\d+\. (.+)/gm, '<li class="ai-li-num">$1</li>')
    // Wrap consecutive <li> groups
    .replace(/((?:<li class="ai-li">.*<\/li>\n?)+)/g, '<ul class="ai-ul">$1</ul>')
    .replace(/((?:<li class="ai-li-num">.*<\/li>\n?)+)/g, '<ol class="ai-ol">$1</ol>')
    // Headers
    .replace(/^#### (.+)/gm, '<h5 class="ai-h5">$1</h5>')
    .replace(/^### (.+)/gm, '<h4 class="ai-h4">$1</h4>')
    .replace(/^## (.+)/gm, '<h3 class="ai-h3">$1</h3>')
    .replace(/^# (.+)/gm, '<h3 class="ai-h3">$1</h3>')
    // Horizontal rule
    .replace(/^---+$/gm, '<hr class="ai-hr">')
    // Paragraph breaks (double newlines)
    .replace(/\n\n/g, '<div class="ai-para-break"></div>')
    // Single newlines → <br>
    .replace(/\n/g, "<br>");

  // Phase 5 — re-inject blocks
  working = working.replace(/\x00BLOCK(\d+)\x00/g, (_m, idx) => blocks[Number(idx)]);

  return sanitizeAiMarkdown(working);
}

/** Escape HTML inside table cells while preserving bold/italic/code */
function escapeInline(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\w)\*([^\s*].*?[^\s*]?)\*(?!\w)/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, '<code class="ai-inline-code">$1</code>');
}

// ---------------------------------------------------------------------------
// Copy button
// ---------------------------------------------------------------------------

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard may not be available */ }
  }

  return (
    <button
      onClick={handleCopy}
      className="p-1 rounded text-text-muted/0 group-hover:text-text-muted
                 hover:!text-text hover:bg-surface-alt transition-all cursor-pointer"
      title="Copy"
    >
      {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Action Preview Card
// ---------------------------------------------------------------------------

function ActionPreviewCard({
  action,
  onConfirm,
  onCancel,
  confirming,
}: {
  action: PendingAction;
  onConfirm: () => void;
  onCancel: () => void;
  confirming: boolean;
}) {
  return (
    <div className="border border-primary/20 rounded-lg p-3 bg-primary/5 space-y-2.5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text">
        <AlertCircle size={14} className="text-primary shrink-0" />
        <span>{action.payload.summary}</span>
      </div>
      <div className="space-y-1">
        {action.payload.displayFields.map((f, i) => (
          <div
            key={i}
            className={`flex justify-between text-xs ${f.label === "Warning" ? "text-amber-600 dark:text-amber-400" : ""}`}
          >
            <span className={f.label === "Warning" ? "font-semibold" : "text-text-muted"}>
              {f.label}
            </span>
            <span className={f.label === "Warning" ? "font-semibold" : "font-medium"}>
              {f.value}
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-2 pt-0.5">
        <button
          onClick={onConfirm}
          disabled={confirming}
          className="bg-primary text-white text-xs px-3 py-1.5 rounded-md hover:bg-primary-hover
                     disabled:opacity-50 cursor-pointer transition-colors"
        >
          {confirming ? (
            <span className="flex items-center gap-1">
              <Loader2 size={12} className="animate-spin" /> Confirming...
            </span>
          ) : (
            "Confirm"
          )}
        </button>
        <button
          onClick={onCancel}
          disabled={confirming}
          className="text-xs px-3 py-1.5 rounded-md border border-border
                     hover:bg-surface-alt disabled:opacity-50 cursor-pointer transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool Steps (collapsible)
// ---------------------------------------------------------------------------

function ToolStepsAccordion({ steps }: { steps: ToolStepUI[] }) {
  const [expanded, setExpanded] = useState(true);
  if (steps.length === 0) return null;

  const running = steps.filter((s) => s.status === "running").length;
  const done = steps.filter((s) => s.status === "done").length;

  return (
    <div className="text-xs">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 text-text-muted hover:text-text transition-colors cursor-pointer"
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Wrench size={11} />
        <span>
          {running > 0
            ? `Running ${running} tool${running > 1 ? "s" : ""}...`
            : `${done} tool${done > 1 ? "s" : ""} completed`}
        </span>
      </button>
      {expanded && (
        <div className="ml-5 mt-1 space-y-0.5">
          {steps.map((step, i) => (
            <div key={i} className="flex items-center gap-1.5 text-text-muted">
              {step.status === "running" ? (
                <Loader2 size={11} className="animate-spin text-primary" />
              ) : (
                <CheckCircle2 size={11} className="text-success" />
              )}
              <span>{SKILL_LABELS[step.name] || step.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main AIChat component
// ---------------------------------------------------------------------------

export function AIChat({ entityType, entityId, onClose: _onClose }: AIChatProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const aiBudget = useAppStore((s) => s.aiBudget);
  const isHardCapped = aiBudget?.status === "hard_cap";
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [conversations, setConversations] = useState<AIConversation[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [toolSteps, setToolSteps] = useState<ToolStepUI[]>([]);
  const [pendingActions, setPendingActions] = useState<PendingAction[]>([]);
  const [confirmingAction, setConfirmingAction] = useState<string | null>(null);
  const [toolWarning, setToolWarning] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [showAiInfo, setShowAiInfo] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const agentRef = useRef<Agent | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Session manager state (feature-flagged)
  const [useSessionManager, setUseSessionManager] = useState(false);
  const [sessionFile, setSessionFile] = useState<string | null>(null);
  const [sessionEntries, setSessionEntries] = useState<SessionEntry[]>([]);
  const [sessionSessions, setSessionSessions] = useState<SessionInfo[]>([]);

  // Check feature flag on mount
  useEffect(() => {
    settingsRepo.get("ai_use_session_manager").then((val) => {
      setUseSessionManager(val === "true");
    });
    // Sync budget on mount so badge is current
    useAppStore.getState().refreshAiBudget();
  }, []);

  useEffect(() => {
    loadConversations().then(async () => {
      // Auto-resume the most recent conversation on mount so context isn't
      // lost when the panel is closed and reopened (or user navigates away).
      if (!useSessionManager && !conversationId) {
        try {
          const convos = entityType && entityId
            ? await aiRepo.getConversationsForEntity(entityType, entityId)
            : await aiRepo.getRecentConversations();
          if (convos.length > 0) {
            const recent = convos[0];
            const msgs = await aiRepo.getMessages(recent.id);
            if (msgs.length > 0) {
              setMessages(msgs);
              setConversationId(recent.id);
            }
          }
        } catch (err) {
          debugLog.ai("WARN", "Auto-resume failed", { error: (err as any)?.message });
        }
      }
    });
    setToolWarning(null);
    agentRef.current = null;
  }, [entityType, entityId, useSessionManager]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, toolSteps, pendingActions, streamingText]);

  // Auto-focus input
  useEffect(() => {
    inputRef.current?.focus();
  }, [conversationId, sessionFile, loading]);

  // ---------------------------------------------------------------------------
  // Conversation loading (dual-path: legacy SQL vs session JSONL)
  // ---------------------------------------------------------------------------

  async function loadConversations() {
    if (useSessionManager) {
      try {
        const sessions = entityType && entityId
          ? await sessionBridge.listSessions(entityType, entityId)
          : await sessionBridge.listAllSessions();
        setSessionSessions(sessions);
      } catch (err) {
        debugLog.ai("ERROR", "Failed to load sessions", { error: (err as any)?.message });
      }
    } else {
      if (entityType && entityId) {
        const convos = await aiRepo.getConversationsForEntity(entityType, entityId);
        setConversations(convos);
      } else {
        const convos = await aiRepo.getRecentConversations();
        setConversations(convos);
      }
    }
  }

  async function loadConversation(id: number) {
    // Legacy SQL path
    const msgs = await aiRepo.getMessages(id);
    setMessages(msgs);
    setConversationId(id);
    setSessionFile(null);
    setSessionEntries([]);
    setShowHistory(false);
    agentRef.current = null;
  }

  async function loadSession(session: SessionInfo) {
    // Session manager path — load entries and rebuild display messages
    try {
      const { entries } = await sessionBridge.loadEntries(session.path);
      setSessionEntries(entries);
      setSessionFile(session.path);
      setConversationId(null);

      // Convert session entries to AIMessage[] for display
      const displayMsgs: AIMessage[] = [];
      for (const entry of entries) {
        if (entry.type !== "message") continue;
        const msg = entry.message;
        const content = typeof msg.content === "string"
          ? msg.content
          : Array.isArray(msg.content)
            ? msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("")
            : "";
        if (!content.trim()) continue;
        displayMsgs.push({
          id: 0,
          conversation_id: 0,
          role: msg.role as "user" | "assistant",
          content,
          model: "model" in msg ? (msg as any).model : null,
          created_at: new Date(msg.timestamp || Date.now()).toISOString(),
        });
      }
      setMessages(displayMsgs);
      setShowHistory(false);

      // Agent gets full session context on next getOrCreateAgent() call
      agentRef.current = null;
    } catch (err) {
      debugLog.ai("ERROR", "Failed to load session", { error: (err as any)?.message });
    }
  }

  function startNewConversation() {
    setMessages([]);
    setConversationId(null);
    setSessionFile(null);
    setSessionEntries([]);
    setShowHistory(false);
    setError(null);
    setToolSteps([]);
    setPendingActions([]);
    setConfirmingAction(null);
    setToolWarning(null);
    setStreamingText(null);
    agentRef.current = null;
  }

  // ---------------------------------------------------------------------------
  // Agent lifecycle
  // ---------------------------------------------------------------------------

  const subscribeToAgent = useCallback((agent: Agent) => {
    return agent.subscribe(async (event: AgentEvent) => {
      switch (event.type) {
        case "message_update": {
          const evt = event.assistantMessageEvent;
          if (evt.type === "text_delta") {
            setStreamingText(
              (prev) => (prev ?? "") + evt.delta
            );
          }
          break;
        }
        case "tool_execution_start":
          debugLog.skill("INFO", `Tool calling: ${event.toolName}`, {
            tool: event.toolName,
          });
          setToolSteps((prev) => [
            ...prev,
            { name: event.toolName, status: "running" },
          ]);
          break;
        case "tool_execution_end":
          debugLog.skill("INFO", `Tool finished: ${event.toolName}`, {
            tool: event.toolName,
          });
          setToolSteps((prev) =>
            prev.map((s) =>
              s.name === event.toolName && s.status === "running"
                ? { ...s, status: "done" }
                : s
            )
          );
          break;
        case "agent_end":
          debugLog.ai("INFO", "Agent turn complete");
          setLoading(false);
          break;
      }
    });
  }, []);

  async function getOrCreateAgent(userMessage?: string): Promise<Agent | null> {
    if (agentRef.current) return agentRef.current;

    let systemPrompt: string;
    if (entityType === "design" && entityId) {
      systemPrompt = await buildDesignContext(entityId);
    } else if (entityType === "order" && entityId) {
      systemPrompt = await buildOrderContext(entityId);
    } else {
      systemPrompt = await buildGeneralContext();
    }

    const dbAccess = (await settingsRepo.get("ai_db_access")) === "true";
    const userRole = currentUser?.role as UserRole | undefined;

    // Rebuild conversation history so the agent resumes with full context.
    // Session manager path: build from JSONL entries.
    // Legacy SQL path: convert displayed messages to AgentMessage format.
    let existingMessages: AgentMessage[] | undefined;
    if (useSessionManager && sessionEntries.length > 0) {
      const ctx = sessionBridge.buildSessionContext(sessionEntries);
      existingMessages = ctx.messages;
      debugLog.ai("INFO", "Resuming agent with session context", {
        entryCount: sessionEntries.length,
        messageCount: ctx.messages.length,
      });
    } else if (!useSessionManager && messages.length > 0) {
      // Legacy path: convert AIMessage[] → AgentMessage[] so the agent
      // remembers the conversation even after a component remount.
      existingMessages = messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          role: m.role as "user",
          content: m.content,
          timestamp: new Date(m.created_at).getTime(),
        })) as AgentMessage[];
      debugLog.ai("INFO", "Resuming agent with legacy SQL messages", {
        messageCount: existingMessages?.length ?? 0,
      });
    }

    const agent = await createBBAgent({
      systemPrompt,
      dbAccessEnabled: dbAccess,
      userRole,
      existingMessages,
      userMessage,
      onPendingAction: (action: PendingAction) => {
        setPendingActions((prev) => [...prev, action]);
      },
    });

    if (!agent) return null;

    setToolWarning(null);
    if (agent.state.tools.length === 0) {
      if (!dbAccess) {
        setToolWarning("Data access disabled — enable in Settings → AI");
      } else {
        setToolWarning("No lookup skills available for your role");
      }
    }

    subscribeToAgent(agent);
    agentRef.current = agent;
    return agent;
  }

  // ---------------------------------------------------------------------------
  // Send message
  // ---------------------------------------------------------------------------

  async function handleSend() {
    if (!input.trim() || loading || pendingActions.length > 0) return;

    const userMessage = input.trim();
    setInput("");
    setError(null);
    setToolSteps([]);
    setStreamingText(null);

    // -----------------------------------------------------------------------
    // Session Manager path
    // -----------------------------------------------------------------------
    if (useSessionManager) {
      // Create session file if this is the first message
      let currentSessionFile = sessionFile;
      if (!currentSessionFile) {
        const { sessionFile: newFile, sessionId } = await sessionBridge.createSession(entityType, entityId);
        currentSessionFile = newFile;
        setSessionFile(newFile);

        // Index the session for fast sidebar lookups
        const title = userMessage.slice(0, 80) + (userMessage.length > 80 ? "..." : "");
        await sessionIndexRepo.upsertSessionIndex({
          session_id: sessionId,
          session_file: newFile,
          entity_type: entityType ?? null,
          entity_id: entityId ?? null,
          title,
          user_id: currentUser?.id ?? null,
          message_count: 0,
          last_model: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      // Append user message to JSONL
      const parentId = sessionBridge.getLeafId(sessionEntries);
      const userEntryId = await sessionBridge.appendMessage(currentSessionFile, {
        role: "user",
        content: userMessage,
        timestamp: Date.now(),
      }, parentId);

      // Update local entries for context building
      const newUserEntry: sessionBridge.SessionMessageEntry = {
        type: "message",
        id: userEntryId,
        parentId,
        timestamp: new Date().toISOString(),
        message: { role: "user", content: userMessage, timestamp: Date.now() },
      };
      setSessionEntries((prev) => [...prev, newUserEntry]);

      const userMsg: AIMessage = {
        id: 0, conversation_id: 0, role: "user",
        content: userMessage, model: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setLoading(true);
      setStreamingText("");

      try {
        const agent = await getOrCreateAgent(userMessage);
        if (!agent) {
          setError("No AI provider configured. Go to Settings → AI to set one up.");
          setLoading(false);
          setStreamingText(null);
          return;
        }

        debugLog.ai("INFO", "Sending prompt to agent (session mode)", {
          messageLength: userMessage.length,
          sessionFile: currentSessionFile,
        });

        await agent.prompt(userMessage);

        if (agent.state.errorMessage) {
          setError(agent.state.errorMessage);
          setStreamingText(null);
          setToolSteps([]);
          setLoading(false);
          return;
        }

        // Persist assistant response to JSONL
        const agentMessages = agent.state.messages;
        const lastAssistantMsg = [...agentMessages].reverse().find((m) => m.role === "assistant");
        if (lastAssistantMsg) {
          const content = extractTextContent(lastAssistantMsg);
          if (content.trim()) {
            const assistantEntryId = await sessionBridge.appendMessage(
              currentSessionFile,
              lastAssistantMsg,
              userEntryId,
            );
            const assistantEntry: sessionBridge.SessionMessageEntry = {
              type: "message",
              id: assistantEntryId,
              parentId: userEntryId,
              timestamp: new Date().toISOString(),
              message: lastAssistantMsg,
            };
            setSessionEntries((prev) => [...prev, assistantEntry]);

            const modelId = "model" in lastAssistantMsg ? (lastAssistantMsg as any).model : "";
            const assistantMsg: AIMessage = {
              id: 0, conversation_id: 0, role: "assistant",
              content, model: modelId,
              created_at: new Date().toISOString(),
            };
            setMessages((prev) => [...prev, assistantMsg]);
          }
        }

        setStreamingText(null);
        setToolSteps([]);

        // Auto-compaction: check if session needs compacting after this turn
        try {
          const resolved = await resolveModelWithSettings();
          if (resolved && currentSessionFile) {
            const latestEntries = await sessionBridge.loadEntries(currentSessionFile);
            const key = await resolveApiKey(resolved.model.provider);
            if (key) {
              const compactionSettings = await loadCompactionSettings();
              const compactedEntries = await compactIfNeeded(
                currentSessionFile,
                latestEntries.entries,
                resolved.model,
                key,
                resolved.model.contextWindow,
                compactionSettings,
              );
              if (compactedEntries) {
                setSessionEntries(compactedEntries);
                debugLog.ai("INFO", "Session compacted after agent turn");
              }
            }
          }
        } catch (compactErr: any) {
          // Compaction failure is non-fatal — log but don't surface to user
          debugLog.ai("WARN", "Auto-compaction failed", { error: compactErr?.message });
        }

        // Sync budget state after successful AI request (non-blocking)
        useAppStore.getState().refreshAiBudget();

        await loadConversations();
      } catch (err: any) {
        debugLog.ai("ERROR", "Agent prompt failed", { error: err?.message });
        setError(err?.message || "Failed to get AI response");
        setStreamingText(null);
      }

      setLoading(false);
      return;
    }

    // -----------------------------------------------------------------------
    // Legacy SQL path
    // -----------------------------------------------------------------------
    let convId = conversationId;
    if (!convId) {
      const title = userMessage.slice(0, 80) + (userMessage.length > 80 ? "..." : "");
      const result = await aiRepo.createConversation(title, entityType, entityId, currentUser?.id);
      convId = result.lastInsertId;
      setConversationId(convId);
    }

    await aiRepo.addMessage(convId, "user", userMessage);
    const userMsg: AIMessage = {
      id: 0,
      conversation_id: convId,
      role: "user",
      content: userMessage,
      model: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    setStreamingText("");

    try {
      const agent = await getOrCreateAgent(userMessage);
      if (!agent) {
        setError("No AI provider configured. Go to Settings → AI to set one up.");
        setLoading(false);
        setStreamingText(null);
        return;
      }

      debugLog.ai("INFO", "Sending prompt to agent", {
        messageLength: userMessage.length,
        preview: userMessage.slice(0, 120),
      });

      await agent.prompt(userMessage);

      if (agent.state.errorMessage) {
        debugLog.ai("ERROR", "Agent returned error", {
          error: agent.state.errorMessage,
        });
        setError(agent.state.errorMessage);
        setStreamingText(null);
        setToolSteps([]);
        setLoading(false);
        return;
      }

      const agentMessages = agent.state.messages;
      const lastAssistantMsg = [...agentMessages].reverse().find((m) => m.role === "assistant");

      if (lastAssistantMsg) {
        const content = extractTextContent(lastAssistantMsg);
        if (content.trim()) {
          const modelId = "model" in lastAssistantMsg ? (lastAssistantMsg as any).model : "";
          await aiRepo.addMessage(convId, "assistant", content, modelId);
          const assistantMsg: AIMessage = {
            id: 0,
            conversation_id: convId,
            role: "assistant",
            content,
            model: modelId,
            created_at: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, assistantMsg]);
        }
      }

      setStreamingText(null);
      setToolSteps([]);

      // Sync budget state after successful AI request (non-blocking)
      useAppStore.getState().refreshAiBudget();

      await loadConversations();
    } catch (err: any) {
      debugLog.ai("ERROR", "Agent prompt failed", { error: err?.message });
      setError(err?.message || "Failed to get AI response");
      setStreamingText(null);
    }

    setLoading(false);
  }

  // ---------------------------------------------------------------------------
  // Confirm / cancel write actions
  // ---------------------------------------------------------------------------

  async function handleConfirmAction(action: PendingAction) {
    if (!currentUser?.id) return;
    if (!useSessionManager && !conversationId) return;
    if (useSessionManager && !sessionFile) return;
    setConfirmingAction(action.toolCallId);
    setError(null);

    debugLog.skill("INFO", `Confirming write action: ${action.skillName}`, {
      skill: action.skillName,
      summary: action.payload.summary,
    });

    try {
      const result = await executeConfirmedSkill(action.skillName, action.payload, currentUser.id);

      const confirmMsg: AIMessage = {
        id: 0,
        conversation_id: conversationId ?? 0,
        role: "assistant",
        content: result,
        model: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, confirmMsg]);

      if (useSessionManager && sessionFile) {
        const parentId = sessionBridge.getLeafId(sessionEntries);
        await sessionBridge.appendMessage(sessionFile, {
          role: "user", content: `[Confirmed action result]: ${result}`, timestamp: Date.now(),
        } as AgentMessage, parentId);
      } else if (conversationId) {
        await aiRepo.addMessage(conversationId, "assistant", result);
      }

      const agent = agentRef.current;
      if (agent) {
        agent.followUp({
          role: "user",
          content: [{ type: "text", text: `The user confirmed the action "${action.payload.summary}". Result: ${result}` }],
          timestamp: Date.now(),
        });

        setLoading(true);
        setStreamingText("");
        setToolSteps([]);

        debugLog.ai("INFO", "Continuing agent after confirmation");
        await agent.continue();

        const agentMessages = agent.state.messages;
        const lastMsg = [...agentMessages].reverse().find((m) => m.role === "assistant");

        if (lastMsg) {
          const content = extractTextContent(lastMsg);
          if (content && content !== result) {
            const modelId = "model" in lastMsg ? (lastMsg as any).model : "";

            if (useSessionManager && sessionFile) {
              const parentId = sessionBridge.getLeafId(sessionEntries);
              await sessionBridge.appendMessage(sessionFile, lastMsg, parentId);
            } else if (conversationId) {
              await aiRepo.addMessage(conversationId, "assistant", content, modelId);
            }

            const followUpMsg: AIMessage = {
              id: 0,
              conversation_id: conversationId ?? 0,
              role: "assistant",
              content,
              model: modelId,
              created_at: new Date().toISOString(),
            };
            setMessages((prev) => [...prev, followUpMsg]);
          }
        }

        setStreamingText(null);
        setLoading(false);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to execute action");
    }

    setPendingActions((prev) => prev.filter((a) => a.toolCallId !== action.toolCallId));
    setConfirmingAction(null);
  }

  async function handleCancelAction(action: PendingAction) {
    const cancelContent = `Action cancelled: ${action.payload.summary}`;
    const cancelMsg: AIMessage = {
      id: 0,
      conversation_id: conversationId ?? 0,
      role: "assistant",
      content: cancelContent,
      model: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, cancelMsg]);

    if (useSessionManager && sessionFile) {
      const parentId = sessionBridge.getLeafId(sessionEntries);
      await sessionBridge.appendMessage(sessionFile, {
        role: "user", content: `[Cancelled action]: ${cancelContent}`, timestamp: Date.now(),
      } as AgentMessage, parentId);
    } else if (conversationId) {
      await aiRepo.addMessage(conversationId, "assistant", cancelContent);
    }

    setPendingActions((prev) => prev.filter((a) => a.toolCallId !== action.toolCallId));
  }

  async function handleDeleteConversation(id: number) {
    await aiRepo.deleteConversation(id);
    if (conversationId === id) startNewConversation();
    await loadConversations();
  }

  async function handleDeleteSession(session: SessionInfo) {
    await sessionBridge.deleteSession(session.path);
    await sessionIndexRepo.deleteSessionIndex(session.id);
    if (sessionFile === session.path) startNewConversation();
    await loadConversations();
  }

  /**
   * Build a descriptive export filename from the conversation title and session ID.
   * Example: "check-thread-inventory-a3f1b2c4.html"
   */
  function buildExportFilename(title: string, sessionId?: string): string {
    // Slugify the title: lowercase, replace non-alphanumeric with hyphens, trim
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50);

    const shortId = sessionId ? sessionId.slice(0, 8) : Date.now().toString(36);
    const datePart = new Date().toISOString().slice(0, 10);

    // Use slug if it has content, otherwise fall back to date
    const base = slug || `conversation-${datePart}`;
    return `${base}-${shortId}.html`;
  }

  /** Export current session conversation to an HTML file download. */
  async function handleExportSession() {
    if (!sessionFile || sessionEntries.length === 0) return;
    try {
      // Load header from the session file for export metadata
      const { header: sessionHeader } = await sessionBridge.loadEntries(sessionFile);
      const infoEntry = sessionEntries.find((e) => e.type === "session_info") as any;
      const title = infoEntry?.name || "Aimbroidery Conversation";
      const html = sessionBridge.exportSessionToHTML(sessionEntries, title, sessionHeader);

      const { save } = await import("@tauri-apps/plugin-dialog");
      const { writeFile, BaseDirectory } = await import("@tauri-apps/plugin-fs");
      const { appDataDir, join } = await import("@tauri-apps/api/path");
      const { invoke } = await import("@tauri-apps/api/core");

      const exportName = buildExportFilename(title, sessionHeader?.id);
      const savePath = await save({
        defaultPath: exportName,
        filters: [{ name: "HTML Files", extensions: ["html"] }],
      });
      if (!savePath) return;

      const tempName = "_ai_export_temp.html";
      const encoder = new TextEncoder();
      await writeFile(tempName, encoder.encode(html), { baseDir: BaseDirectory.AppData });

      const base = await appDataDir();
      const source = await join(base, tempName);
      await invoke("copy_file_to", { source, destination: savePath });

      debugLog.ai("INFO", "Exported session to HTML", { path: savePath });
    } catch (err: any) {
      // Fallback: browser download (for pnpm dev without Tauri)
      try {
        const infoEntry = sessionEntries.find((e) => e.type === "session_info") as any;
        const title = infoEntry?.name || "Aimbroidery Conversation";
        const html = sessionBridge.exportSessionToHTML(sessionEntries, title);
        const blob = new Blob([html], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = buildExportFilename(title);
        a.click();
        URL.revokeObjectURL(url);
      } catch (fallbackErr) {
        debugLog.ai("WARN", "Export failed", { error: (fallbackErr as any)?.message });
      }
    }
  }

  /** Branch from the last assistant message — creates a new conversation fork. */
  async function handleBranchConversation() {
    if (!sessionFile || sessionEntries.length === 0) return;
    try {
      const leafId = sessionBridge.getLeafId(sessionEntries);
      if (!leafId) return;

      // Find the last user message to branch from (re-ask a different question)
      let branchFromId: string | null = null;
      for (let i = sessionEntries.length - 1; i >= 0; i--) {
        const e = sessionEntries[i];
        if (e.type === "message" && (e as any).message?.role === "user") {
          branchFromId = e.parentId;
          break;
        }
      }

      if (!branchFromId) {
        debugLog.ai("WARN", "No user message found to branch from");
        return;
      }

      // Create a new session that starts with the conversation up to the branch point
      const { sessionFile: newFile } = await sessionBridge.createSession(
        entityType, entityId ? Number(entityId) : null,
      );

      // Copy entries up to (and including) the branch point
      for (const entry of sessionEntries) {
        if (entry.type === "message" || entry.type === "compaction" || entry.type === "session_info") {
          await sessionBridge.appendEntry(newFile, entry);
        }
        if (entry.id === branchFromId) break;
      }

      // Add a branch marker
      const branchEntry: sessionBridge.BranchSummaryEntry = {
        type: "branch_summary",
        id: crypto.randomUUID(),
        parentId: branchFromId,
        timestamp: new Date().toISOString(),
        fromId: branchFromId,
        summary: "Branched from previous conversation",
      };
      await sessionBridge.appendEntry(newFile, branchEntry);

      // Index the new session
      const newSessionId = newFile.split("/").pop()?.replace(".jsonl", "") || crypto.randomUUID();
      const now = new Date().toISOString();
      await sessionIndexRepo.upsertSessionIndex({
        session_id: newSessionId,
        session_file: newFile,
        entity_type: entityType || null,
        entity_id: entityId ? Number(entityId) : null,
        title: "Branched conversation",
        user_id: null,
        message_count: sessionEntries.filter((e) => e.type === "message").length,
        last_model: null,
        created_at: now,
        updated_at: now,
      });

      // Load the new session
      await loadConversations();
      const newSession: SessionInfo = {
        id: newSessionId,
        path: newFile,
        entityType: entityType || null,
        entityId: entityId ? Number(entityId) : null,
        name: "Branched conversation",
        firstMessage: "",
        messageCount: 0,
        created: new Date(),
        modified: new Date(),
      };
      await loadSession(newSession);
      debugLog.ai("INFO", "Created branch", { from: sessionFile, to: newFile });
    } catch (err: any) {
      debugLog.ai("WARN", "Branch failed", { error: err?.message });
    }
  }

  // ---------------------------------------------------------------------------
  // Auto-resize textarea
  // ---------------------------------------------------------------------------

  /** Recalculate textarea height to fit content (up to 120px) */
  function resizeTextarea(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 120) + "px";
  }

  function handleInputChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setInput(e.target.value);
    resizeTextarea(e.target);
  }

  function handlePaste() {
    // Resize after the paste value has been applied (next microtask)
    requestAnimationFrame(() => resizeTextarea(inputRef.current));
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  // Reset textarea height when input is cleared (e.g. after send)
  useEffect(() => {
    if (input === "") {
      resizeTextarea(inputRef.current);
    }
  }, [input]);

  // ---------------------------------------------------------------------------
  // Suggested prompts & rotating tips
  // ---------------------------------------------------------------------------

  const suggestedPrompts =
    entityType === "design"
      ? [
          "Suggest thread colors for dark garments",
          "What underlay works best here?",
          "Help describe this to the customer",
        ]
      : entityType === "order"
        ? [
            "Draft a status update email",
            "Suggest pricing for this order",
            "Best approach for this garment?",
          ]
        : [
            "Plan my day",
            "Show me what needs restocking",
            "What orders are due this week?",
          ];

  // Rotating tips that cycle on mount — shows one at a time
  const tips = [
    "Try: \"Make a task for today to follow up with Sarah\"",
    "Ask me to restock low thread — I'll create a purchase order",
    "I can draft emails, look up orders, and check inventory",
    "Say \"plan my day\" and I'll scan orders, inventory & deadlines",
    "I remember our conversation — ask follow-up questions anytime",
    "Try: \"What orders are overdue?\" or \"Show all rush orders\"",
    "I can create invoices, adjust stock, and update order status",
    "Export this chat as HTML with the download button above ↑",
  ];
  const [tipIndex] = useState(() => Math.floor(Math.random() * tips.length));

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="flex flex-col h-full bg-surface">
      {/* Toolbar row */}
      <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border bg-surface">
        <button
          onClick={() => setShowHistory(!showHistory)}
          className={`flex items-center gap-1 text-[11px] px-2 py-1 rounded-md transition-colors cursor-pointer
                     ${showHistory ? "bg-primary/10 text-primary" : "text-text-muted hover:text-text hover:bg-surface-alt"}`}
          title="Conversation history"
        >
          <History size={12} />
          History
        </button>
        <button
          onClick={startNewConversation}
          className="flex items-center gap-1 text-[11px] text-text-muted hover:text-text px-2 py-1 rounded-md
                     hover:bg-surface-alt transition-colors cursor-pointer"
          title="New conversation"
        >
          <Plus size={12} />
          New
        </button>
        <div className="flex-1" />
        {useSessionManager && sessionFile && sessionEntries.length > 0 && (
          <>
            <button
              onClick={handleExportSession}
              className="p-1 rounded-md transition-colors cursor-pointer text-text-muted hover:text-text hover:bg-surface-alt"
              title="Export conversation as HTML"
            >
              <Download size={13} />
            </button>
            <button
              onClick={handleBranchConversation}
              className="p-1 rounded-md transition-colors cursor-pointer text-text-muted hover:text-text hover:bg-surface-alt"
              title="Branch conversation (create a fork)"
            >
              <GitBranch size={13} />
            </button>
          </>
        )}
        <button
          onClick={() => openDocumentsFolder().catch(() => {})}
          className="p-1 rounded-md transition-colors cursor-pointer text-text-muted hover:text-text hover:bg-surface-alt"
          title="Open shop documents folder"
        >
          <FolderOpen size={13} />
        </button>
        <button
          onClick={() => setShowAiInfo(!showAiInfo)}
          className={`p-1 rounded-md transition-colors cursor-pointer
                     ${showAiInfo ? "bg-primary/10 text-primary" : "text-text-muted hover:text-text hover:bg-surface-alt"}`}
          title="About AI Assistant"
        >
          <Info size={13} />
        </button>
      </div>

      {/* Context indicator */}
      {entityType && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-surface-alt/50 text-[11px] text-text-muted">
          <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" />
          <span>
            Context: <span className="capitalize font-medium text-text">{entityType}</span>
            {entityId && <span className="text-text-muted"> #{entityId}</span>}
          </span>
        </div>
      )}

      {/* Tool warning */}
      {toolWarning && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border
                        bg-warning-light text-[11px] text-warning">
          <Info size={12} className="shrink-0" />
          <span>{toolWarning}</span>
        </div>
      )}

      {/* AI info banner */}
      {showAiInfo && (
        <div className="px-3 py-2 bg-surface-alt border-b border-border text-[11px] text-text-muted leading-relaxed space-y-1">
          <p><strong>Local models</strong> (Ollama) run on your hardware. Speed depends on your CPU/GPU.</p>
          <p><strong>Cloud providers</strong> (Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, or any OpenAI-compatible endpoint) use an API key from your own account. Configure in Settings → AI.</p>
          <p><strong>Write actions</strong> always ask for confirmation before changing data.</p>
          <p className="text-text-muted/60 italic">AI responses may be inaccurate. Verify important details.</p>
        </div>
      )}

      {/* Conversation history dropdown */}
      {showHistory && (
        <div className="border-b border-border max-h-48 overflow-y-auto bg-surface">
          {useSessionManager ? (
            // Session manager mode — list JSONL sessions
            sessionSessions.length === 0 ? (
              <p className="text-xs text-text-muted p-3 text-center">No conversations yet</p>
            ) : (
              sessionSessions.map((s) => (
                <div
                  key={s.id}
                  className={`flex items-center justify-between px-3 py-2 hover:bg-surface-alt cursor-pointer
                             ${s.path === sessionFile ? "bg-surface-alt border-l-2 border-l-primary" : ""}`}
                >
                  <button
                    onClick={() => loadSession(s)}
                    className="flex-1 text-left truncate text-xs cursor-pointer text-text"
                  >
                    {s.name || s.firstMessage || "New conversation"}
                  </button>
                  <span className="text-[10px] text-text-muted/50 ml-1 shrink-0">
                    {s.messageCount}
                  </span>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDeleteSession(s); }}
                    className="text-text-muted hover:text-danger ml-2 cursor-pointer shrink-0 p-1 rounded hover:bg-surface"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))
            )
          ) : (
            // Legacy SQL mode — list ai_conversations
            conversations.length === 0 ? (
              <p className="text-xs text-text-muted p-3 text-center">No conversations yet</p>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={`flex items-center justify-between px-3 py-2 hover:bg-surface-alt cursor-pointer
                             ${c.id === conversationId ? "bg-surface-alt border-l-2 border-l-primary" : ""}`}
                >
                  <button
                    onClick={() => loadConversation(c.id)}
                    className="flex-1 text-left truncate text-xs cursor-pointer text-text"
                  >
                    {c.title}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDeleteConversation(c.id); }}
                    className="text-text-muted hover:text-danger ml-2 cursor-pointer shrink-0 p-1 rounded hover:bg-surface"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))
            )
          )}
        </div>
      )}

      {/* Messages area */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {/* Empty state */}
        {messages.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center h-full gap-4 py-8">
            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
              <Sparkles size={20} className="text-primary" />
            </div>
            <p className="text-sm text-text-muted text-center max-w-[280px]">
              {entityType ? "Ask about embroidery, look up details, or get help with this item."
                : "Manage orders, inventory, tasks, and email — all from here."}
            </p>
            <div className="space-y-1.5 w-full max-w-[280px]">
              {suggestedPrompts.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => { setInput(prompt); inputRef.current?.focus(); }}
                  className="w-full text-left text-xs border border-border rounded-lg px-3 py-2
                             hover:bg-surface-alt hover:border-primary/30 cursor-pointer
                             text-text-muted hover:text-text transition-all"
                >
                  <MessageSquare size={11} className="inline mr-1.5 opacity-40" />
                  {prompt}
                </button>
              ))}
            </div>
            {!entityType && (
              <p className="text-[11px] text-text-muted/60 text-center max-w-[260px] italic">
                {tips[tipIndex]}
              </p>
            )}
          </div>
        )}

        {/* Message list */}
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "user" ? (
              /* User bubble */
              <div className="max-w-[80%] rounded-2xl rounded-br-sm px-3.5 py-2 text-[13px]
                              bg-primary text-white leading-relaxed">
                {msg.content}
              </div>
            ) : (
              /* Assistant bubble */
              <div className="group max-w-[88%] space-y-1">
                <div
                  className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-[13px]
                             bg-surface-alt text-text border border-border leading-relaxed
                             ai-markdown"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }}
                />
                {/* Action buttons (visible on hover) */}
                <div className="flex items-center gap-0.5 pl-1 h-5">
                  <CopyButton text={msg.content} />
                  {/* Retry on last assistant message */}
                  {i === messages.length - 1 && msg.role === "assistant" && !loading && (
                    <button
                      onClick={() => {
                        // Find the last user message and re-send it
                        const lastUser = [...messages].reverse().find((m) => m.role === "user");
                        if (lastUser) {
                          setInput(lastUser.content);
                        }
                      }}
                      className="p-1 rounded text-text-muted/0 group-hover:text-text-muted
                                 hover:!text-text hover:bg-surface-alt transition-all cursor-pointer"
                      title="Retry"
                    >
                      <RotateCcw size={12} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}

        {/* Pending action cards */}
        {pendingActions.map((action) => (
          <div key={action.toolCallId} className="flex justify-start">
            <div className="max-w-[88%]">
              <ActionPreviewCard
                action={action}
                onConfirm={() => handleConfirmAction(action)}
                onCancel={() => handleCancelAction(action)}
                confirming={confirmingAction === action.toolCallId}
              />
            </div>
          </div>
        ))}

        {/* Streaming response */}
        {streamingText !== null && streamingText.length > 0 && (
          <div className="flex justify-start">
            <div className="max-w-[88%] rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-[13px]
                            bg-surface-alt text-text border border-primary/20 leading-relaxed
                            ai-markdown animate-in">
              <span dangerouslySetInnerHTML={{ __html: renderMarkdown(streamingText) }} />
              <span className="inline-block w-0.5 h-3.5 bg-primary/60 animate-pulse ml-0.5 align-text-bottom rounded-full" />
            </div>
          </div>
        )}

        {/* Loading indicator */}
        {loading && (streamingText === null || streamingText === "") && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 bg-surface-alt border border-border space-y-2">
              <ToolStepsAccordion steps={toolSteps} />
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary/60 animate-bounce" style={{ animationDelay: "0ms" }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-primary/60 animate-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-primary/60 animate-bounce" style={{ animationDelay: "300ms" }} />
                </div>
                <span>{toolSteps.length > 0 ? "Processing..." : "Thinking..."}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Error banner */}
      {error && (
        <div className="px-3 py-2 bg-danger-light border-t border-danger/20 flex items-center justify-between gap-3">
          <p className="text-xs text-danger">{error}</p>
          {error.startsWith("No AI provider configured") && (
            <Link
              to="/settings?section=ai"
              className="text-xs font-medium text-primary hover:text-primary-hover whitespace-nowrap"
            >
              Set up AI →
            </Link>
          )}
        </div>
      )}

      {/* Input area — or hard cap notice when budget is exhausted */}
      {isHardCapped ? (
        <div className="border-t border-danger/30 p-3 bg-danger/5">
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={18} className="text-danger shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-danger">AI budget exhausted</p>
              <p className="text-[11px] text-text-muted mt-0.5">
                You've used all {aiBudget ? formatTokenCount(aiBudget.budget) : ""} tokens for this billing period.
                Upgrade your plan for a higher limit, or purchase credit packs.
              </p>
              <div className="flex items-center gap-2 mt-2">
                <button
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-lg
                             bg-primary text-white hover:bg-primary-hover transition-colors cursor-pointer"
                  onClick={() => getAccountPortalUrl("/billing").then((url) => {
                    if (url) window.open(url, "_blank");
                  })}
                >
                  <ArrowUpCircle size={12} />
                  Upgrade Plan
                </button>
                <button
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-lg
                             border border-border text-text hover:bg-surface-alt transition-colors cursor-pointer"
                  onClick={() => getPortalCreditsUrl().then((url) => {
                    if (url) window.open(url, "_blank");
                  })}
                >
                  <CreditCard size={12} />
                  Buy Credits
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="border-t border-border p-2.5 bg-surface">
          <form
            onSubmit={(e) => { e.preventDefault(); handleSend(); }}
            className="flex items-end gap-2"
          >
            <div className="flex-1 flex flex-col">
              <textarea
                ref={inputRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={
                  pendingActions.length > 0
                    ? "Confirm or cancel the action above..."
                    : "Ask anything..."
                }
                className="w-full border border-border rounded-xl px-3 py-2 text-[13px] outline-none
                           focus:border-primary/50 focus:ring-1 focus:ring-primary/20
                           bg-surface text-text resize-none leading-relaxed
                           placeholder:text-text-muted/60"
                disabled={loading || pendingActions.length > 0}
                rows={1}
                style={{ maxHeight: 120 }}
              />
              <span className="text-[10px] text-text-muted/50 mt-0.5 ml-1 select-none">
                Shift + Enter for new line
              </span>
            </div>
            <button
              type="submit"
              disabled={loading || !input.trim() || pendingActions.length > 0}
              className="bg-primary text-white rounded-xl px-3 py-2 hover:bg-primary-hover
                         disabled:opacity-40 cursor-pointer transition-colors shrink-0"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractTextContent(msg: AgentMessage): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((block: any) => block.type === "text")
      .map((block: any) => block.text)
      .join("");
  }
  return "";
}
