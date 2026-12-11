import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Circle,
  CheckCircle2,
  Clock,
  Lock,
  Bot,
  Trash2,
  RotateCcw,
  ArrowUpCircle,
  ArrowRightCircle,
  ArrowDownCircle,
  AlertCircle,
  Link2,
  X,
  Filter,
} from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import { taskRepo } from "../lib/repositories";
import { computeEffectiveStatus } from "../lib/repositories/taskRepository";
import type {
  Task,
  TaskCreateData,
  TaskUpdateData,
  TaskStatus,
  TaskPriority,
  TaskAssignee,
  TaskCategory,
} from "../lib/repositories/taskRepository";


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type ViewMode = "daily" | "weekly";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getWeekDates(date: Date): Date[] {
  const start = new Date(date);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function isToday(d: Date): boolean {
  return isSameDay(d, new Date());
}

function isPast(dateStr: string): boolean {
  const today = toDateStr(new Date());
  return dateStr < today;
}

const PRIORITY_CONFIG: Record<TaskPriority, { icon: typeof AlertCircle; color: string; label: string }> = {
  urgent: { icon: AlertCircle, color: "text-danger", label: "Urgent" },
  high: { icon: ArrowUpCircle, color: "text-warning", label: "High" },
  normal: { icon: ArrowRightCircle, color: "text-text-muted", label: "Normal" },
  low: { icon: ArrowDownCircle, color: "text-text-muted opacity-50", label: "Low" },
};

const CATEGORY_CONFIG: Record<TaskCategory, { color: string; label: string }> = {
  general: { color: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300", label: "General" },
  production: { color: "bg-status-blue-bg text-status-blue-text", label: "Production" },
  follow_up: { color: "bg-status-yellow-bg text-status-yellow-text", label: "Follow Up" },
  restock: { color: "bg-status-orange-bg text-status-orange-text", label: "Restock" },
  billing: { color: "bg-status-green-bg text-status-green-text", label: "Billing" },
  prospecting: { color: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300", label: "Prospecting" },
  admin: { color: "bg-gray-200 text-gray-600 dark:bg-gray-600 dark:text-gray-300", label: "Admin" },
};

const STATUS_ICONS: Record<TaskStatus, typeof Circle> = {
  pending: Circle,
  in_progress: Clock,
  done: CheckCircle2,
  cancelled: Trash2,
  blocked: Lock,
};

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function TaskPlanner() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>("daily");
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [filterStatus, setFilterStatus] = useState<TaskStatus | "all">("all");
  const [filterAssignee, setFilterAssignee] = useState<TaskAssignee | "all">("all");
  const [filterCategory, setFilterCategory] = useState<TaskCategory | "all">("all");
  const [quickAddTitle, setQuickAddTitle] = useState("");

  const aiEnabled = true;

  const loadTasks = useCallback(async () => {
    try {
      if (viewMode === "daily") {
        const dayTasks = await taskRepo.getByDate(toDateStr(currentDate));
        setTasks(dayTasks);
      } else {
        const weekDates = getWeekDates(currentDate);
        const start = toDateStr(weekDates[0]);
        const end = toDateStr(weekDates[6]);
        const weekTasks = await taskRepo.getByDateRange(start, end);
        setTasks(weekTasks);
      }
      const all = await taskRepo.getAll();
      setAllTasks(all);
    } catch (err) {
      console.error("Failed to load tasks:", err);
    } finally {
      setLoading(false);
    }
  }, [currentDate, viewMode]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // -- Navigation --

  const goToday = () => setCurrentDate(new Date());

  const goPrev = () => {
    const d = new Date(currentDate);
    if (viewMode === "daily") d.setDate(d.getDate() - 1);
    else d.setDate(d.getDate() - 7);
    setCurrentDate(d);
  };

  const goNext = () => {
    const d = new Date(currentDate);
    if (viewMode === "daily") d.setDate(d.getDate() + 1);
    else d.setDate(d.getDate() + 7);
    setCurrentDate(d);
  };

  // -- Quick add --

  const handleQuickAdd = async () => {
    const title = quickAddTitle.trim();
    if (!title) return;
    await taskRepo.create({
      title,
      scheduled_date: toDateStr(currentDate),
      due_date: toDateStr(currentDate),
    });
    setQuickAddTitle("");
    loadTasks();
  };

  // -- Status toggle (click circle to cycle) --

  const cycleStatus = async (task: Task) => {
    let next: TaskStatus;
    switch (task.status) {
      case "pending": next = "in_progress"; break;
      case "in_progress": next = "done"; break;
      case "done": next = "pending"; break;
      case "blocked": return; // can't manually toggle blocked
      default: return;
    }
    await taskRepo.update(task.id, { status: next });
    loadTasks();
  };

  // -- Filtering --

  // Surface dependency-derived "blocked" status in the UI. The stored status
  // stays "pending"; we compute the effective status against the full task set
  // (same read-time approach the background AI runner uses via getReadyTasks) so
  // a task with unmet dependencies shows as blocked here too. `allTasks` provides
  // blocker context beyond the current day/week view; until it loads we fall back
  // to the raw status to avoid a false "blocked" flash.
  const displayTasks = tasks.map((t) => ({
    ...t,
    status: computeEffectiveStatus(t, allTasks.length ? allTasks : undefined),
  }));

  const filteredTasks = displayTasks.filter((t) => {
    if (filterStatus !== "all" && t.status !== filterStatus) return false;
    if (filterAssignee !== "all" && t.assigned_to !== filterAssignee) return false;
    if (filterCategory !== "all" && t.category !== filterCategory) return false;
    return true;
  });

  // -- Group tasks by status for daily Kanban columns --

  const pendingTasks = filteredTasks.filter((t) => t.status === "pending" || t.status === "blocked");
  const inProgressTasks = filteredTasks.filter((t) => t.status === "in_progress");
  const doneTasks = filteredTasks.filter((t) => t.status === "done");

  // -- Format header date --

  const headerDate = viewMode === "daily"
    ? `${DAY_NAMES_FULL[currentDate.getDay()]}, ${currentDate.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
    : (() => {
        const week = getWeekDates(currentDate);
        return `${week[0].toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${week[6].toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
      })();

  if (loading) return <LoadingSpinner />;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <CheckSquare size={24} className="text-primary" />
          <h1 className="text-2xl font-bold">Task Planner</h1>
        </div>
        <button
          onClick={() => setShowCreateForm(true)}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Task
        </button>
      </div>

      {/* Controls bar */}
      <div className="flex items-center justify-between bg-surface border border-border rounded-lg p-3">
        <div className="flex items-center gap-2">
          {/* View toggle */}
          <div className="flex bg-surface-alt rounded-lg overflow-hidden border border-border">
            <button
              className={`px-3 py-1.5 text-sm font-medium transition-colors ${viewMode === "daily" ? "bg-primary text-white" : "hover:bg-surface"}`}
              onClick={() => setViewMode("daily")}
            >
              Day
            </button>
            <button
              className={`px-3 py-1.5 text-sm font-medium transition-colors ${viewMode === "weekly" ? "bg-primary text-white" : "hover:bg-surface"}`}
              onClick={() => setViewMode("weekly")}
            >
              Week
            </button>
          </div>

          {/* Date nav */}
          <button onClick={goPrev} className="p-1.5 rounded-lg hover:bg-surface-alt"><ChevronLeft size={18} /></button>
          <button onClick={goToday} className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-surface-alt">Today</button>
          <button onClick={goNext} className="p-1.5 rounded-lg hover:bg-surface-alt"><ChevronRight size={18} /></button>
          <span className="text-sm font-medium ml-2">{headerDate}</span>
          {isToday(currentDate) && <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">Today</span>}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-2">
          <Filter size={14} className="text-text-muted" />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as TaskStatus | "all")}
            className="border border-border rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary bg-surface cursor-pointer"
          >
            <option value="all">All status</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="done">Done</option>
            <option value="blocked">Blocked</option>
          </select>
          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value as TaskAssignee | "all")}
            className="border border-border rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary bg-surface cursor-pointer"
          >
            <option value="all">All assignees</option>
            <option value="user">Me</option>
            <option value="ai">AI</option>
          </select>
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as TaskCategory | "all")}
            className="border border-border rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary bg-surface cursor-pointer"
          >
            <option value="all">All categories</option>
            <option value="general">General</option>
            <option value="production">Production</option>
            <option value="follow_up">Follow Up</option>
            <option value="restock">Restock</option>
            <option value="billing">Billing</option>
            <option value="prospecting">Prospecting</option>
            <option value="admin">Admin</option>
          </select>
        </div>
      </div>

      {/* Quick add */}
      <div className="flex gap-2">
        <input
          value={quickAddTitle}
          onChange={(e) => setQuickAddTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleQuickAdd()}
          placeholder={`Add a task for ${isToday(currentDate) ? "today" : headerDate}...`}
          className="flex-1 border border-border rounded-lg px-4 py-2 text-sm outline-none focus:border-primary bg-surface"
        />
        <button
          onClick={handleQuickAdd}
          disabled={!quickAddTitle.trim()}
          className="px-4 py-2 bg-primary text-white rounded-lg text-sm hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Add
        </button>
      </div>

      {/* Task views */}
      {viewMode === "daily" ? (
        <DailyView
          pending={pendingTasks}
          inProgress={inProgressTasks}
          done={doneTasks}
          onCycleStatus={cycleStatus}
          onSelect={setSelectedTask}
          allTasks={allTasks}
          aiEnabled={aiEnabled}
        />
      ) : (
        <WeeklyView
          currentDate={currentDate}
          tasks={filteredTasks}
          onCycleStatus={cycleStatus}
          onSelect={setSelectedTask}
          allTasks={allTasks}
          aiEnabled={aiEnabled}
        />
      )}

      {/* Task detail slide-out */}
      {selectedTask && (
        <TaskDetailPanel
          task={selectedTask}
          allTasks={allTasks}
          onClose={() => setSelectedTask(null)}
          onSave={async (updates) => {
            await taskRepo.update(selectedTask.id, updates);
            setSelectedTask(null);
            loadTasks();
          }}
          onDelete={async () => {
            await taskRepo.remove(selectedTask.id);
            setSelectedTask(null);
            loadTasks();
          }}
          aiEnabled={aiEnabled}
          navigate={navigate}
        />
      )}

      {/* Create task modal */}
      {showCreateForm && (
        <TaskCreateModal
          onClose={() => setShowCreateForm(false)}
          onCreate={async (data) => {
            await taskRepo.create(data);
            setShowCreateForm(false);
            loadTasks();
          }}
          allTasks={allTasks}
          defaultDate={toDateStr(currentDate)}
          aiEnabled={aiEnabled}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Task Card
// ---------------------------------------------------------------------------

function TaskCard({
  task,
  onCycleStatus,
  onSelect,
  allTasks: _allTasks,
  aiEnabled,
  compact,
}: {
  task: Task;
  onCycleStatus: (t: Task) => void;
  onSelect: (t: Task) => void;
  allTasks: Task[];
  aiEnabled: boolean;
  compact?: boolean;
}) {
  const pri = PRIORITY_CONFIG[task.priority as TaskPriority] ?? PRIORITY_CONFIG.normal;
  const PriIcon = pri.icon;
  const cat = CATEGORY_CONFIG[task.category as TaskCategory] ?? CATEGORY_CONFIG.general;
  const StatusIcon = STATUS_ICONS[task.status as TaskStatus] ?? Circle;
  const isBlocked = task.status === "blocked";
  const isOverdue = task.due_date && isPast(task.due_date) && task.status !== "done";
  const blockerIds = JSON.parse(task.blocked_by || "[]") as number[];

  return (
    <div
      className={`bg-surface rounded-lg border p-3 cursor-pointer transition-all hover:shadow-md group ${
        isBlocked ? "opacity-60 border-border" : isOverdue ? "border-danger/40" : "border-border hover:border-primary/30"
      }`}
      onClick={() => onSelect(task)}
    >
      <div className="flex items-start gap-2">
        {/* Status circle — click to cycle */}
        <button
          onClick={(e) => { e.stopPropagation(); onCycleStatus(task); }}
          className={`mt-0.5 flex-shrink-0 transition-colors ${
            task.status === "done" ? "text-success" : isBlocked ? "text-text-muted" : "text-text-muted hover:text-primary"
          }`}
          title={isBlocked ? "Blocked" : "Click to change status"}
        >
          <StatusIcon size={18} />
        </button>

        <div className="flex-1 min-w-0">
          <div className={`text-sm font-medium leading-snug ${task.status === "done" ? "line-through text-text-muted" : ""}`}>
            {task.title}
          </div>

          {!compact && (
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              {/* Priority */}
              {task.priority !== "normal" && (
                <span className={`inline-flex items-center gap-0.5 text-xs ${pri.color}`}>
                  <PriIcon size={12} />
                  {pri.label}
                </span>
              )}

              {/* Category chip */}
              <span className={`text-xs px-1.5 py-0.5 rounded ${cat.color}`}>{cat.label}</span>

              {/* Assignee */}
              {task.assigned_to === "ai" && aiEnabled && (
                <span className="inline-flex items-center gap-0.5 text-xs text-primary">
                  <Bot size={12} />
                  AI
                </span>
              )}

              {/* Due time */}
              {task.due_time && (
                <span className="text-xs text-text-muted">{task.due_time}</span>
              )}

              {/* Overdue badge */}
              {isOverdue && (
                <span className="text-xs text-danger font-medium">Overdue</span>
              )}

              {/* Blocked indicator */}
              {isBlocked && blockerIds.length > 0 && (
                <span className="text-xs text-text-muted">
                  Waiting on {blockerIds.length} task{blockerIds.length > 1 ? "s" : ""}
                </span>
              )}

              {/* Recurrence */}
              {task.recurrence && (
                <span className="inline-flex items-center gap-0.5 text-xs text-text-muted">
                  <RotateCcw size={10} />
                  {task.recurrence}
                </span>
              )}

              {/* Linked entity */}
              {task.linked_entity_type && (
                <span className="inline-flex items-center gap-0.5 text-xs text-text-muted">
                  <Link2 size={10} />
                  {task.linked_entity_type} #{task.linked_entity_id}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Daily View (Kanban columns)
// ---------------------------------------------------------------------------

function DailyView({
  pending,
  inProgress,
  done,
  onCycleStatus,
  onSelect,
  allTasks,
  aiEnabled,
}: {
  pending: Task[];
  inProgress: Task[];
  done: Task[];
  onCycleStatus: (t: Task) => void;
  onSelect: (t: Task) => void;
  allTasks: Task[];
  aiEnabled: boolean;
}) {
  return (
    <div className="grid grid-cols-3 gap-4">
      <KanbanColumn
        title="To Do"
        count={pending.length}
        icon={<Circle size={16} className="text-text-muted" />}
        tasks={pending}
        onCycleStatus={onCycleStatus}
        onSelect={onSelect}
        allTasks={allTasks}
        aiEnabled={aiEnabled}
      />
      <KanbanColumn
        title="In Progress"
        count={inProgress.length}
        icon={<Clock size={16} className="text-primary" />}
        tasks={inProgress}
        onCycleStatus={onCycleStatus}
        onSelect={onSelect}
        allTasks={allTasks}
        aiEnabled={aiEnabled}
      />
      <KanbanColumn
        title="Done"
        count={done.length}
        icon={<CheckCircle2 size={16} className="text-success" />}
        tasks={done}
        onCycleStatus={onCycleStatus}
        onSelect={onSelect}
        allTasks={allTasks}
        aiEnabled={aiEnabled}
      />
    </div>
  );
}

function KanbanColumn({
  title,
  count,
  icon,
  tasks,
  onCycleStatus,
  onSelect,
  allTasks,
  aiEnabled,
}: {
  title: string;
  count: number;
  icon: React.ReactNode;
  tasks: Task[];
  onCycleStatus: (t: Task) => void;
  onSelect: (t: Task) => void;
  allTasks: Task[];
  aiEnabled: boolean;
}) {
  return (
    <div className="bg-surface-alt/30 rounded-lg border border-border">
      <div className="flex items-center gap-2 p-3 border-b border-border">
        {icon}
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs bg-surface-alt px-1.5 py-0.5 rounded-full text-text-muted">{count}</span>
      </div>
      <div className="p-2 space-y-2 min-h-[200px] max-h-[calc(100vh-400px)] overflow-y-auto">
        {tasks.length === 0 ? (
          <div className="text-center text-text-muted text-xs py-8 opacity-60">
            No tasks
          </div>
        ) : (
          tasks.map((t) => (
            <TaskCard
              key={t.id}
              task={t}
              onCycleStatus={onCycleStatus}
              onSelect={onSelect}
              allTasks={allTasks}
              aiEnabled={aiEnabled}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Weekly View
// ---------------------------------------------------------------------------

function WeeklyView({
  currentDate,
  tasks,
  onCycleStatus,
  onSelect,
  allTasks,
  aiEnabled,
}: {
  currentDate: Date;
  tasks: Task[];
  onCycleStatus: (t: Task) => void;
  onSelect: (t: Task) => void;
  allTasks: Task[];
  aiEnabled: boolean;
}) {
  const weekDates = getWeekDates(currentDate);

  const tasksByDay = weekDates.map((day) => {
    const dayStr = toDateStr(day);
    return tasks.filter(
      (t) => (t.scheduled_date === dayStr) || (!t.scheduled_date && t.due_date === dayStr)
    );
  });

  return (
    <div className="grid grid-cols-7 gap-2">
      {weekDates.map((day, i) => {
        const dayStr = toDateStr(day);
        const today = isToday(day);
        return (
          <div key={dayStr} className={`rounded-lg border min-h-[300px] ${today ? "border-primary/50 bg-primary/5" : "border-border bg-surface-alt/30"}`}>
            <div className={`p-2 border-b text-center ${today ? "border-primary/30" : "border-border"}`}>
              <div className="text-xs text-text-muted">{DAY_NAMES[i]}</div>
              <div className={`text-sm font-semibold ${today ? "text-primary" : ""}`}>
                {day.getDate()}
              </div>
            </div>
            <div className="p-1.5 space-y-1.5 overflow-y-auto max-h-[calc(100vh-350px)]">
              {tasksByDay[i].map((t) => (
                <TaskCard
                  key={t.id}
                  task={t}
                  onCycleStatus={onCycleStatus}
                  onSelect={onSelect}
                  allTasks={allTasks}
                  aiEnabled={aiEnabled}
                  compact
                />
              ))}
              {tasksByDay[i].length === 0 && (
                <div className="text-center text-text-muted text-xs py-4 opacity-40">—</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Task Detail Panel (slide-out)
// ---------------------------------------------------------------------------

function TaskDetailPanel({
  task,
  allTasks,
  onClose,
  onSave,
  onDelete,
  aiEnabled,
  navigate,
}: {
  task: Task;
  allTasks: Task[];
  onClose: () => void;
  onSave: (updates: TaskUpdateData) => Promise<void>;
  onDelete: () => Promise<void>;
  aiEnabled: boolean;
  navigate: (path: string) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [status, setStatus] = useState(task.status);
  const [priority, setPriority] = useState(task.priority);
  const [assignedTo, setAssignedTo] = useState(task.assigned_to);
  const [dueDate, setDueDate] = useState(task.due_date ?? "");
  const [dueTime, setDueTime] = useState(task.due_time ?? "");
  const [scheduledDate, setScheduledDate] = useState(task.scheduled_date ?? "");
  const [category, setCategory] = useState(task.category);
  const [recurrence, setRecurrence] = useState(task.recurrence ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [activity, setActivity] = useState<import("../lib/repositories/taskRepository").TaskActivity[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    taskRepo.getActivityForTask(task.id).then(setActivity).catch(() => {});
  }, [task.id]);

  const handleSave = async () => {
    setSaving(true);
    await onSave({
      title,
      description: description || null,
      status: status as TaskStatus,
      priority: priority as TaskPriority,
      assigned_to: assignedTo as TaskAssignee,
      due_date: dueDate || null,
      due_time: dueTime || null,
      scheduled_date: scheduledDate || null,
      category: category as TaskCategory,
      recurrence: (recurrence || null) as "daily" | "weekly" | "monthly" | null,
      notes: notes || null,
    });
    setSaving(false);
  };

  const blockerIds = JSON.parse(task.blocked_by || "[]") as number[];
  const blockerTasks = blockerIds
    .map((id) => allTasks.find((t) => t.id === id))
    .filter(Boolean) as Task[];

  return (
    <div className="fixed inset-0 z-40 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30" />
      <div
        className="relative w-full max-w-lg bg-surface border-l border-border shadow-xl overflow-y-auto animate-slide-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 bg-surface border-b border-border px-5 py-3 flex items-center justify-between z-10">
          <h2 className="font-semibold">Task Details</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={onDelete}
              className="p-1.5 text-text-muted hover:text-danger rounded-lg hover:bg-surface-alt"
              title="Cancel task"
            >
              <Trash2 size={16} />
            </button>
            <button onClick={onClose} className="p-1.5 text-text-muted hover:text-text rounded-lg hover:bg-surface-alt">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Title */}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full text-lg font-semibold bg-transparent outline-none border-b border-transparent focus:border-primary pb-1"
            placeholder="Task title"
          />

          {/* Description */}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="w-full bg-surface-alt border border-border rounded-lg p-3 text-sm outline-none focus:border-primary resize-none"
            placeholder="Add a description..."
          />

          {/* Status & Priority row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="pending">Pending</option>
                <option value="in_progress">In Progress</option>
                <option value="done">Done</option>
                <option value="blocked">Blocked</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          {/* Assignment & Category row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Assigned To</label>
              <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value as TaskAssignee)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="user">Me</option>
                {aiEnabled && <option value="ai">AI Assistant</option>}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value as TaskCategory)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                {Object.entries(CATEGORY_CONFIG).map(([val, cfg]) => (
                  <option key={val} value={val}>{cfg.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Due Date</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Due Time</label>
              <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Scheduled</label>
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
          </div>

          {/* Recurrence */}
          <div>
            <label className="text-xs font-medium text-text-muted block mb-1">Repeat</label>
            <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
              <option value="">No repeat</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>

          {/* Notes */}
          <div>
            <label className="text-xs font-medium text-text-muted block mb-1">Notes</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="w-full bg-surface-alt border border-border rounded-lg p-3 text-sm outline-none focus:border-primary resize-none"
              placeholder="Add notes..."
            />
          </div>

          {/* Dependencies */}
          {blockerTasks.length > 0 && (
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Blocked By</label>
              <div className="space-y-1">
                {blockerTasks.map((bt) => (
                  <div key={bt.id} className="flex items-center gap-2 text-sm bg-surface-alt px-3 py-1.5 rounded-lg">
                    {bt.status === "done" ? (
                      <CheckCircle2 size={14} className="text-success" />
                    ) : (
                      <Lock size={14} className="text-text-muted" />
                    )}
                    <span className={bt.status === "done" ? "line-through text-text-muted" : ""}>{bt.title}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Linked entity */}
          {task.linked_entity_type && task.linked_entity_id && (
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Linked To</label>
              <button
                onClick={() => {
                  const path = `/${task.linked_entity_type === "customer" ? "customers" : task.linked_entity_type === "order" ? "orders" : task.linked_entity_type === "design" ? "designs" : task.linked_entity_type === "invoice" ? "invoices" : task.linked_entity_type}/${task.linked_entity_id}`;
                  navigate(path);
                }}
                className="flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <Link2 size={14} />
                {task.linked_entity_type} #{task.linked_entity_id}
              </button>
            </div>
          )}

          {/* AI result */}
          {task.ai_result && (
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">AI Result</label>
              <div className="bg-surface-alt border border-border rounded-lg p-3 text-sm whitespace-pre-wrap max-h-48 overflow-y-auto">
                {task.ai_result}
              </div>
              {task.ai_executed_at && (
                <div className="text-xs text-text-muted mt-1">
                  Executed {new Date(task.ai_executed_at).toLocaleString()}
                </div>
              )}
            </div>
          )}

          {/* Activity timeline */}
          {activity.length > 0 && (
            <div>
              <label className="text-xs font-medium text-text-muted block mb-2">Activity</label>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {activity.map((a) => (
                  <div key={a.id} className="flex items-start gap-2 text-xs text-text-muted">
                    <div className="w-1.5 h-1.5 rounded-full bg-text-muted mt-1.5 flex-shrink-0" />
                    <div>
                      <span className="font-medium">{a.action.replace(/_/g, " ")}</span>
                      {a.old_value && a.new_value && (
                        <span>: {a.old_value} → {a.new_value}</span>
                      )}
                      {!a.old_value && a.new_value && (
                        <span>: {a.new_value}</span>
                      )}
                      <span className="ml-2 opacity-60">
                        {a.performed_by && `by ${a.performed_by}`}
                        {" · "}
                        {new Date(a.created_at).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Save button */}
          <div className="pt-2">
            <button
              onClick={handleSave}
              disabled={saving || !title.trim()}
              className="w-full bg-primary text-white py-2.5 rounded-lg font-medium hover:bg-primary-hover disabled:opacity-40 transition-colors"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create Task Modal
// ---------------------------------------------------------------------------

function TaskCreateModal({
  onClose,
  onCreate,
  allTasks,
  defaultDate,
  aiEnabled,
}: {
  onClose: () => void;
  onCreate: (data: TaskCreateData) => Promise<void>;
  allTasks: Task[];
  defaultDate: string;
  aiEnabled: boolean;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [assignedTo, setAssignedTo] = useState<TaskAssignee>("user");
  const [dueDate, setDueDate] = useState(defaultDate);
  const [dueTime, setDueTime] = useState("");
  const [scheduledDate, setScheduledDate] = useState(defaultDate);
  const [category, setCategory] = useState<TaskCategory>("general");
  const [recurrence, setRecurrence] = useState("");
  const [blockedBy, setBlockedBy] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);

  const availableBlockers = allTasks.filter(
    (t) => t.status !== "done" && t.status !== "cancelled"
  );

  const handleCreate = async () => {
    if (!title.trim()) return;
    setCreating(true);
    await onCreate({
      title: title.trim(),
      description: description || null,
      priority,
      assigned_to: assignedTo,
      due_date: dueDate || null,
      due_time: dueTime || null,
      scheduled_date: scheduledDate || null,
      category,
      recurrence: (recurrence || null) as "daily" | "weekly" | "monthly" | null,
      blocked_by: blockedBy,
    });
    setCreating(false);
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-surface rounded-lg modal w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-border">
          <h2 className="font-semibold">New Task</h2>
          <button onClick={onClose} className="p-1 text-text-muted hover:text-text"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Title */}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="w-full text-lg font-medium bg-transparent outline-none border-b border-border focus:border-primary pb-2"
            placeholder="What needs to be done?"
            onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && handleCreate()}
          />

          {/* Description */}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="w-full bg-surface-alt border border-border rounded-lg p-3 text-sm outline-none focus:border-primary resize-none"
            placeholder="Add details (optional)..."
          />

          {/* Priority & Category */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value as TaskCategory)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                {Object.entries(CATEGORY_CONFIG).map(([val, cfg]) => (
                  <option key={val} value={val}>{cfg.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Assignment */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Assign To</label>
              <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value as TaskAssignee)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="user">Me</option>
                {aiEnabled && <option value="ai">AI Assistant</option>}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Repeat</label>
              <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary">
                <option value="">No repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Due Date</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Due Time</label>
              <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Scheduled</label>
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface outline-none focus:border-primary" />
            </div>
          </div>

          {/* Dependencies */}
          {availableBlockers.length > 0 && (
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Blocked By (optional)</label>
              <div className="max-h-32 overflow-y-auto border border-border rounded-lg divide-y divide-border">
                {availableBlockers.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-surface-alt cursor-pointer text-sm">
                    <input
                      type="checkbox"
                      checked={blockedBy.includes(t.id)}
                      onChange={(e) => {
                        setBlockedBy((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                        );
                      }}
                      className="rounded border-border"
                    />
                    {t.title}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt">
            Cancel
          </button>
          <button
            onClick={handleCreate}
            disabled={creating || !title.trim()}
            className="px-4 py-2 text-sm bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-40 transition-colors"
          >
            {creating ? "Creating..." : "Create Task"}
          </button>
        </div>
      </div>
    </div>
  );
}
