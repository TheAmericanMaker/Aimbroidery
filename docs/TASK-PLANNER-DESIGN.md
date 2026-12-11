# Task Planner — Feature Design

> **Phase:** TBD (proposed as next major feature after Phase 19)
> **Size:** L (Large)
> **Status:** Design draft — awaiting review

---

## Why This Feature

The AI assistant can answer questions, look up data, create orders, and draft emails — but it can't *plan*. There's no way to say "here are the 6 things I need done today" and have the app track them, sequence them, or let the AI chip away at the automatable ones in the background.

This feature turns shop-tools from a reactive tool (you ask, it answers) into a proactive partner (it knows what needs doing and helps get through the list).

**Real-world scenarios this enables:**

- Monday morning: "Show me what's due this week" → planner with order deadlines, follow-ups, and restock tasks
- "Reorder low thread colors and email the Johnson proof when you get a chance" → two tasks queued, AI handles both
- "Before I can ship the Acme order, I need the proof approved and the thread restocked" → dependency chain, tracked
- "Mark the digitizing as done, I finished it" → sign-off, next dependent task unblocks

---

## Design Principles

1. **Simple over sophisticated.** This is a shop planner, not Jira. A solo operator should understand the entire system in 5 minutes.
2. **AI is a helper, not a dispatcher.** The user is always in control. The AI can suggest, execute assigned tasks, and update status — but never acts on write operations without confirmation.
3. **Reuse what exists.** Calendar events, order due dates, automation rules — these already generate "things to do." The planner surfaces and sequences them rather than replacing them.
4. **Offline-first.** All task data in SQLite. AI background execution happens locally via existing agent infrastructure.

---

## Research Notes

Three reference implementations were studied. Key takeaways adapted for shop-tools:

| Concept | Borrowed From | Adaptation |
|---------|---------------|------------|
| Task lifecycle (pending → in_progress → done) | All three | Simplified to 5 statuses (no "lost" or "timed_out" — single user, no distributed agents) |
| Dependency blocking | openclaw TaskFlow | Lightweight: task can list blocker IDs, UI shows blocked badge, AI skips blocked tasks |
| Confirmation before write actions | hermes-agent | Already built — reuse `requiresConfirmation` skill pattern |
| AI background queue | paperclip execution model | Stripped to basics: queue of AI-assigned tasks, process one at a time, pause on confirmation needed |
| Activity audit log | paperclip | Reuse existing `status_changes` pattern — append-only log per task |
| Recurrence | hermes-agent cron | Optional repeat rule (daily/weekly/monthly) stored as simple string |

**Deferred (future):** Multi-agent orchestration, org hierarchy, budget enforcement, atomic checkout, heartbeat systems. These patterns from openclaw and paperclip are well-documented in the research and can be layered in when multi-user task delegation and team-based workflows are needed. The data model below is designed to accommodate these additions without breaking changes (e.g., `assigned_user_id` already supports multi-user, `task_activity` already provides the audit trail enterprise needs).

---

## Data Model

### `tasks` table

```sql
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','in_progress','done','cancelled','blocked')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK(priority IN ('low','normal','high','urgent')),

  -- Assignment
  assigned_to TEXT NOT NULL DEFAULT 'user'
    CHECK(assigned_to IN ('user','ai')),
  assigned_user_id INTEGER REFERENCES users(id),

  -- Scheduling
  due_date TEXT,                    -- ISO date (YYYY-MM-DD)
  due_time TEXT,                    -- Optional time (HH:MM)
  scheduled_date TEXT,              -- When to work on it (may differ from due)
  recurrence TEXT,                  -- 'daily' | 'weekly' | 'monthly' | null
  recurrence_end_date TEXT,         -- Stop repeating after this date

  -- Dependencies
  blocked_by TEXT DEFAULT '[]',     -- JSON array of task IDs that must be 'done' first

  -- Linking to existing entities
  linked_entity_type TEXT,          -- 'order' | 'customer' | 'design' | 'invoice' | 'prospect' | null
  linked_entity_id INTEGER,

  -- AI execution
  ai_skill TEXT,                    -- Skill name to execute (e.g., 'create_invoice', 'draft_email')
  ai_params TEXT DEFAULT '{}',      -- JSON params for the skill
  ai_result TEXT,                   -- Result after AI execution
  ai_executed_at TEXT,              -- When AI completed it

  -- Category / grouping
  category TEXT NOT NULL DEFAULT 'general'
    CHECK(category IN ('general','production','follow_up','restock','billing','prospecting','admin')),

  -- Metadata
  completed_at TEXT,
  completed_by TEXT,                -- 'user' | 'ai'
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### `task_activity` table

```sql
CREATE TABLE IF NOT EXISTS task_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  action TEXT NOT NULL,             -- 'created' | 'status_changed' | 'assigned' | 'ai_executed' | 'note_added' | 'dependency_added' | 'dependency_resolved'
  old_value TEXT,
  new_value TEXT,
  performed_by TEXT,                -- 'user' | 'ai' | user display name
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### Integration with existing tables

No changes to existing tables. Instead, the planner auto-generates tasks by scanning:

- **Orders** with upcoming `due_date` → production tasks
- **Invoices** past due → follow-up tasks
- **Thread spools** below reorder threshold → restock tasks
- **Prospects** needing outreach → prospecting tasks
- **Design approvals** pending → follow-up tasks

These "auto-suggested" tasks appear in a suggestion tray. The user promotes them to real tasks with one click (or the AI can suggest them during planning).

---

## Task Lifecycle

```
                    ┌─────────────┐
                    │   pending   │
                    └──────┬──────┘
                           │
              ┌────────────┼────────────┐
              │            │            │
              ▼            ▼            ▼
        ┌──────────┐ ┌──────────┐ ┌──────────┐
        │ blocked  │ │in_progress│ │cancelled │
        └────┬─────┘ └────┬─────┘ └──────────┘
             │            │
             │  (deps met) │
             └─────►┌─────┘
                    │
                    ▼
              ┌──────────┐
              │   done   │
              └──────────┘
```

- **pending** → ready to start, no blockers
- **blocked** → has unfinished dependencies (auto-computed from `blocked_by`)
- **in_progress** → being worked on (by user or AI)
- **done** → completed, with `completed_at` timestamp
- **cancelled** → dropped, kept for history

Status transitions are logged to `task_activity`.

---

## Dependency System

Simple and practical:

- A task's `blocked_by` is a JSON array of task IDs: `[3, 7]`
- If any blocker task is not `done`, the dependent task shows as `blocked`
- When a blocker is completed, all dependents auto-recheck and unblock if ready
- UI shows blocked tasks with a lock icon and "Waiting on: [task title]" chip
- No circular dependency detection needed at this scale (UI prevents it — can only pick from existing non-dependent tasks)

**Example:** "Ship Acme order" is blocked by "Get proof approved" (task 3) and "Restock red thread" (task 7). When both are done, "Ship Acme order" auto-moves to `pending`.

---

## AI Task Execution

### How it works

1. User creates a task and assigns it to "AI" (or says "hey AI, reorder the low thread colors")
2. The task stores the skill name and parameters: `ai_skill: "generate_reorder_list"`, `ai_params: {}`
3. The AI background runner picks up unblocked AI-assigned tasks in priority order
4. For **read-only skills** (lookups, analysis): executes automatically, stores result in `ai_result`
5. For **write skills** (create order, send email): builds the confirmation preview, then **pauses** and notifies the user — the task stays `in_progress` until the user approves

### Background runner

Not a separate process — runs within the existing AI agent on a timer:

```
Every 5 minutes (configurable):
  1. Query: SELECT * FROM tasks WHERE assigned_to = 'ai' AND status = 'pending' ORDER BY priority, due_date
  2. For each task (up to 3 per cycle):
     a. Check dependencies (skip if blocked)
     b. Look up the skill by ai_skill name
     c. Execute (or build confirmation for write skills)
     d. Update task status + ai_result
     e. Log to task_activity
```

The runner is a lightweight `setInterval` in the React app — no Rust changes needed. It reuses the existing agent and skill infrastructure.

### User override

- User can pause/resume the AI runner globally (toggle in Settings)
- Individual tasks can be reassigned from AI → user and back
- AI never touches tasks assigned to "user"
- A toast notification appears when the AI completes a task or needs approval

---

## UI Design

### 1. Task Planner Page (new top-level page)

**Daily view (default):**
- Date picker at top (defaults to today)
- Three columns or sections: To Do | In Progress | Done
- Each task card shows: title, priority badge, category chip, due time (if set), assignee icon (person or bot), blocked indicator
- "Add Task" button + quick-add input at top
- AI suggestion tray at bottom: "Suggested tasks based on your data" (collapsible)

**Weekly view:**
- 7-column grid (Mon–Sun), tasks placed by `scheduled_date`
- Drag to reschedule (updates `scheduled_date`)
- Unscheduled tasks in a sidebar

**Shared elements:**
- Filter bar: by category, assignee (user/AI/all), status, priority
- "Plan my day" button → asks AI to suggest a prioritized task list for today based on due dates, order statuses, and inventory levels

### 2. Task Detail Panel (slide-out or modal)

- Title, description (markdown), status, priority, category
- Assignment toggle: User ↔ AI
- Due date + time pickers
- Dependency picker: search existing tasks to add as blockers
- Linked entity: link to an order, customer, design, etc. (with navigation)
- AI execution section (if AI-assigned): skill name, parameters preview, result display
- Activity timeline: creation, status changes, AI execution log, notes
- Notes field for freeform text

### 3. Sidebar Integration

- New nav item: "Tasks" with a Lucide `CheckSquare` icon
- Badge showing count of tasks due today that aren't done
- Positioned between Calendar and AI Chat in the nav order

### 4. AI Chat Integration

The AI can interact with tasks conversationally:

- "What's on my plate today?" → lists today's tasks
- "Add a task to follow up with Johnson by Friday" → creates task
- "Mark the thread reorder as done" → updates status
- "What's blocking the Acme shipment?" → checks dependencies
- "Plan my week" → generates suggested tasks from order/invoice/inventory data

---

## AI Skills (4 new skills)

### `browse_tasks` (read-only)
- List tasks by date range, status, assignee, category
- Show task details including dependencies and activity
- "What AI tasks are waiting for approval?"

### `create_task` (write, requires confirmation)
- Create a new task with all fields
- Validate linked entities exist
- Auto-detect category from context

### `update_task` (write, requires confirmation)
- Change status, priority, assignment, dates
- Add/remove dependencies
- Add notes

### `plan_day` (read-only, analysis)
- Scans orders (due dates, statuses), invoices (overdue), inventory (low stock), prospects (stale), pending approvals
- Generates a prioritized task list for a given date
- Returns structured suggestions the user can promote to real tasks

---

## Recurrence

For repeating tasks (e.g., "Check thread inventory every Monday"):

- `recurrence`: `'daily'` | `'weekly'` | `'monthly'` | `null`
- When a recurring task is marked `done`, a new instance is auto-created with the next date
- `recurrence_end_date` prevents infinite creation
- Recurring tasks show a repeat icon in the UI

---

## Implementation Plan

### Milestone 1: Data + Basic UI (Size: M)
- [ ] Database migration: `tasks` + `task_activity` tables
- [ ] `taskRepository.ts` — full CRUD + query methods
- [ ] Task Planner page: daily view with add/edit/complete
- [ ] Task detail panel with all fields
- [ ] Sidebar nav item with badge count
- [ ] Status transitions with activity logging

### Milestone 2: Dependencies + Weekly View (Size: S)
- [ ] Dependency picker UI (search + add blockers)
- [ ] Auto-block/unblock logic on status change
- [ ] Weekly view with drag-to-reschedule
- [ ] Linked entity display + navigation

### Milestone 3: AI Skills (Size: M)
- [ ] `browse_tasks` skill
- [ ] `create_task` skill (with confirmation)
- [ ] `update_task` skill (with confirmation)
- [ ] `plan_day` analysis skill
- [ ] Register all 4 in skill index (brings total to 28)

### Milestone 4: AI Background Runner (Size: M)
- [ ] Background task processor (setInterval-based)
- [ ] Skill execution for AI-assigned tasks
- [ ] Confirmation pause for write skills + toast notification
- [ ] Settings toggle for AI runner (on/off + interval)
- [ ] AI suggestion tray on planner page

### Milestone 5: Polish (Size: S)
- [ ] Recurrence: auto-create next instance on completion
- [ ] "Plan my day" AI button on planner page
- [ ] Calendar integration: tasks with due dates appear on calendar
- [ ] Print view for daily task list
- [ ] Keyboard shortcuts: `g+t` → Tasks page, `n+t` → New Task

---

## Availability

The whole planner, including AI task assignment, background execution and `plan_day` analysis, is part of the community application with no tier gating. AI features need a configured AI provider.

---

## What This Is NOT

- **Not a project management tool (yet).** No sprints, story points, epics, or burndown charts in this phase. The data model supports adding these later.
- **Not multi-user task delegation (yet).** Tasks are assigned to "user" or "AI" in this phase. The `assigned_user_id` column and `task_activity` audit trail are already in place so that multi-user delegation, team dashboards, and manager sign-off can be layered in later without schema changes.
- **Not a replacement for the calendar.** The calendar shows dates; the planner shows work. They complement each other (tasks with due dates show on both).
- **Not autonomous AI.** The AI processes a queue of explicitly assigned tasks. It never decides on its own what to do. Write actions always require human approval. (A future version could allow auto-approval policies for trusted skill types — the `task_activity` log provides the audit trail needed for that.)
