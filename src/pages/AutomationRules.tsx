import { useEffect, useState } from "react";
import {
  Zap, Plus, Trash2, ToggleLeft, ToggleRight, Clock, CheckCircle,
  AlertCircle, ChevronDown, ChevronRight, Copy,
} from "lucide-react";
import EmptyState from "../components/EmptyState";
import {
  getRules, createRule, deleteRule, toggleRule, getExecutionLog,
  getTriggerLabel, getActionLabel, RULE_TEMPLATES,
  type AutomationRule, type AutomationExecution, type TriggerType, type ActionType,
  type TriggerFilter, type ActionPayload,
} from "../lib/automationEngine";

// Only `status_change` is actually fired by the engine (see automationEngine.ts
// `fireTrigger`). The event-style triggers (invoice_created, inventory_low,
// order_overdue, design_approved) were never wired to any caller, so offering
// them here let users create rules that silently never ran. The equivalent
// intents are already expressible as `status_change` rules (e.g. a design
// entity reaching "approved"), so only that option is exposed.
const TRIGGER_TYPES: { value: TriggerType; label: string }[] = [
  { value: "status_change", label: "Status Change" },
];

const ACTION_TYPES: { value: ActionType; label: string }[] = [
  { value: "send_email", label: "Send Email" },
  { value: "update_status", label: "Update Status" },
  { value: "log_note", label: "Log a Note" },
];

const ENTITY_TYPES = ["order", "design", "invoice"];
const ORDER_STATUSES = ["quote", "approved", "in_production", "completed", "delivered", "cancelled"];

export function AutomationRules() {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [executions, setExecutions] = useState<(AutomationExecution & { rule_name: string })[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);

  // Form state
  const [form, setForm] = useState({
    name: "",
    trigger_type: "status_change" as TriggerType,
    trigger_entity: "order",
    filter_new_status: "",
    filter_old_status: "",
    action_type: "send_email" as ActionType,
    email_subject: "",
    email_body: "",
    action_new_status: "",
    action_note: "",
    cooldown_minutes: 60,
  });

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    const [r, e] = await Promise.all([getRules(), getExecutionLog(30)]);
    setRules(r);
    setExecutions(e);
  }

  async function handleCreate() {
    if (!form.name.trim()) return;

    const filter: TriggerFilter = {};
    if (form.filter_new_status) filter.new_status = form.filter_new_status;
    if (form.filter_old_status) filter.old_status = form.filter_old_status;

    const payload: ActionPayload = {};
    if (form.action_type === "send_email") {
      payload.subject = form.email_subject;
      payload.body = form.email_body;
    } else if (form.action_type === "update_status") {
      payload.new_status = form.action_new_status;
    } else if (form.action_type === "log_note") {
      payload.note = form.action_note;
    }

    await createRule({
      name: form.name,
      trigger_type: form.trigger_type,
      trigger_entity: form.trigger_entity || undefined,
      trigger_filter: filter,
      action_type: form.action_type,
      action_payload: payload,
      cooldown_minutes: form.cooldown_minutes,
    });

    setShowCreate(false);
    resetForm();
    loadData();
  }

  function resetForm() {
    setForm({
      name: "",
      trigger_type: "status_change",
      trigger_entity: "order",
      filter_new_status: "",
      filter_old_status: "",
      action_type: "send_email",
      email_subject: "",
      email_body: "",
      action_new_status: "",
      action_note: "",
      cooldown_minutes: 60,
    });
  }

  async function handleDelete(id: number) {
    await deleteRule(id);
    loadData();
  }

  async function handleToggle(id: number, currentEnabled: number) {
    await toggleRule(id, currentEnabled === 0);
    loadData();
  }

  function applyTemplate(idx: number) {
    const t = RULE_TEMPLATES[idx];
    setForm({
      name: t.name,
      trigger_type: t.trigger_type,
      trigger_entity: t.trigger_entity || "order",
      filter_new_status: (t.trigger_filter as any).new_status || "",
      filter_old_status: (t.trigger_filter as any).old_status || "",
      action_type: t.action_type,
      email_subject: (t.action_payload as any).subject || "",
      email_body: (t.action_payload as any).body || "",
      action_new_status: (t.action_payload as any).new_status || "",
      action_note: (t.action_payload as any).note || "",
      cooldown_minutes: 60,
    });
    setShowCreate(true);
    setShowTemplates(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Zap size={24} /> Automation Rules
        </h1>
        <div className="flex gap-2">
          <button
            onClick={() => setShowTemplates(!showTemplates)}
            className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg text-sm hover:bg-surface-alt cursor-pointer"
          >
            <Copy size={14} /> Templates
          </button>
          <button
            onClick={() => { setShowCreate(!showCreate); if (showCreate) resetForm(); }}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg text-sm hover:bg-primary-hover cursor-pointer"
          >
            <Plus size={14} /> New Rule
          </button>
        </div>
      </div>

      {/* Templates */}
      {showTemplates && (
        <div className="bg-surface border border-border rounded-lg p-4 space-y-2">
          <h3 className="text-sm font-semibold mb-2">Pre-built Templates</h3>
          {RULE_TEMPLATES.map((t, i) => (
            <div key={i} className="flex items-center justify-between border border-border rounded px-3 py-2">
              <div>
                <div className="text-sm font-medium">{t.name}</div>
                <div className="text-xs text-text-muted">{t.description}</div>
              </div>
              <button
                onClick={() => applyTemplate(i)}
                className="text-xs px-3 py-1 border border-primary text-primary rounded hover:bg-info-light cursor-pointer"
              >
                Use
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Create Form */}
      {showCreate && (
        <div className="bg-surface border border-border rounded-lg p-4 space-y-4">
          <h3 className="text-sm font-semibold">Create Automation Rule</h3>

          <div>
            <label className="block text-sm font-medium mb-1">Rule Name</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Email customer on completion"
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">When (Trigger)</label>
              <select
                value={form.trigger_type}
                onChange={(e) => setForm({ ...form, trigger_type: e.target.value as TriggerType })}
                className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
              >
                {TRIGGER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Entity</label>
              <select
                value={form.trigger_entity}
                onChange={(e) => setForm({ ...form, trigger_entity: e.target.value })}
                className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
              >
                {ENTITY_TYPES.map((t) => (
                  <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Cooldown (min)</label>
              <input
                type="number"
                value={form.cooldown_minutes}
                onChange={(e) => setForm({ ...form, cooldown_minutes: parseInt(e.target.value) || 60 })}
                className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
              />
            </div>
          </div>

          {form.trigger_type === "status_change" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium mb-1">From Status (optional)</label>
                <select
                  value={form.filter_old_status}
                  onChange={(e) => setForm({ ...form, filter_old_status: e.target.value })}
                  className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                >
                  <option value="">Any</option>
                  {ORDER_STATUSES.map((s) => (
                    <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">To Status</label>
                <select
                  value={form.filter_new_status}
                  onChange={(e) => setForm({ ...form, filter_new_status: e.target.value })}
                  className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                >
                  <option value="">Any</option>
                  {ORDER_STATUSES.map((s) => (
                    <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <hr className="border-border" />

          <div>
            <label className="block text-sm font-medium mb-1">Then (Action)</label>
            <select
              value={form.action_type}
              onChange={(e) => setForm({ ...form, action_type: e.target.value as ActionType })}
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
            >
              {ACTION_TYPES.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </div>

          {form.action_type === "send_email" && (
            <div className="space-y-2">
              <input
                type="text"
                value={form.email_subject}
                onChange={(e) => setForm({ ...form, email_subject: e.target.value })}
                placeholder="Email subject (supports {{variables}})"
                className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
              />
              <textarea
                rows={4}
                value={form.email_body}
                onChange={(e) => setForm({ ...form, email_body: e.target.value })}
                placeholder="Email body (supports {{customer_name}}, {{order_number}}, {{business_signature}}, etc.)"
                className="w-full border border-border rounded px-3 py-2 text-sm bg-surface resize-none"
              />
              <p className="text-xs text-text-muted">
                Variables: {"{{customer_name}}"}, {"{{order_number}}"}, {"{{new_status}}"}, {"{{business_signature}}"}
              </p>
            </div>
          )}

          {form.action_type === "update_status" && (
            <select
              value={form.action_new_status}
              onChange={(e) => setForm({ ...form, action_new_status: e.target.value })}
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
            >
              <option value="">Select new status...</option>
              {ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
              ))}
            </select>
          )}

          {form.action_type === "log_note" && (
            <textarea
              rows={2}
              value={form.action_note}
              onChange={(e) => setForm({ ...form, action_note: e.target.value })}
              placeholder="Note text (supports {{variables}})"
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface resize-none"
            />
          )}

          <div className="flex gap-2">
            <button
              onClick={handleCreate}
              disabled={!form.name.trim()}
              className="bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
            >
              Create Rule
            </button>
            <button
              onClick={() => { setShowCreate(false); resetForm(); }}
              className="border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Rules List */}
      {rules.length === 0 ? (
        <EmptyState icon={Zap} title="No automation rules yet" description="Create a rule or start from a template." />
      ) : (
        <div className="space-y-2">
          {rules.map((rule) => {
            const filter: TriggerFilter = safeJSON(rule.trigger_filter);
            return (
              <div
                key={rule.id}
                className={`border rounded-lg px-4 py-3 ${
                  rule.enabled ? "border-border bg-surface" : "border-border/50 bg-surface-alt/50 opacity-60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => handleToggle(rule.id, rule.enabled)}
                      className="cursor-pointer"
                      title={rule.enabled ? "Disable" : "Enable"}
                    >
                      {rule.enabled ? (
                        <ToggleRight size={20} className="text-success" />
                      ) : (
                        <ToggleLeft size={20} className="text-text-muted" />
                      )}
                    </button>
                    <div>
                      <div className="text-sm font-medium">{rule.name}</div>
                      <div className="text-xs text-text-muted flex items-center gap-2">
                        <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded">
                          {getTriggerLabel(rule.trigger_type as TriggerType)}
                        </span>
                        {rule.trigger_entity && <span>{rule.trigger_entity}</span>}
                        {filter.new_status && (
                          <span>→ {filter.new_status.replace(/_/g, " ")}</span>
                        )}
                        <span className="text-text-muted">then</span>
                        <span className="bg-accent-light px-1.5 py-0.5 rounded">
                          {getActionLabel(rule.action_type as ActionType)}
                        </span>
                        <span className="text-text-muted flex items-center gap-0.5">
                          <Clock size={10} /> {rule.cooldown_minutes}m cooldown
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDelete(rule.id)}
                    className="text-text-muted hover:text-danger cursor-pointer p-1"
                    title="Delete"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Execution Log */}
      <div>
        <button
          onClick={() => { setShowLog(!showLog); if (!showLog) getExecutionLog(50).then(setExecutions); }}
          className="flex items-center gap-2 text-sm font-medium text-text-muted hover:text-text cursor-pointer"
        >
          {showLog ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          Execution Log ({executions.length})
        </button>
        {showLog && executions.length > 0 && (
          <div className="mt-2 border border-border rounded divide-y divide-border max-h-64 overflow-y-auto">
            {executions.map((e) => (
              <div key={e.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                <div className="flex items-center gap-2">
                  {e.status === "success" ? (
                    <CheckCircle size={12} className="text-success" />
                  ) : e.status === "skipped" ? (
                    <Clock size={12} className="text-text-muted" />
                  ) : (
                    <AlertCircle size={12} className="text-danger" />
                  )}
                  <span className="font-medium">{e.rule_name}</span>
                  {e.entity_type && <span className="text-text-muted">{e.entity_type} #{e.entity_id}</span>}
                  <span className="text-text-muted truncate max-w-xs">{e.result}</span>
                </div>
                <span className="text-text-muted whitespace-nowrap">
                  {new Date(e.executed_at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function safeJSON(str: string): Record<string, any> {
  try { return JSON.parse(str); } catch { return {}; }
}
