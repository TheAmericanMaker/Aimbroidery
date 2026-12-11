import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  X,
  Calendar as CalendarIcon,
  ExternalLink,
  Trash2,
  Edit3,
} from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import { calendarRepo } from "../lib/repositories";
import type {
  AggregatedCalendarItem,
  CalendarEventCreateData,
  CalendarEventUpdateData,
  EventSource,
} from "../lib/repositories/calendarRepository";
import { useAppStore } from "../lib/store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type ViewMode = "month" | "week" | "day";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_NAMES_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const EVENT_COLORS: Record<string, { bg: string; text: string; dot: string }> = {
  blue:    { bg: "bg-status-blue-bg",   text: "text-status-blue-text",   dot: "bg-[var(--color-status-blue-text)]" },
  cyan:    { bg: "bg-status-blue-bg",   text: "text-status-blue-text",   dot: "bg-[var(--color-status-blue-text)]" },
  green:   { bg: "bg-status-green-bg",  text: "text-status-green-text",  dot: "bg-[var(--color-status-green-text)]" },
  emerald: { bg: "bg-status-green-bg",  text: "text-status-green-text",  dot: "bg-[var(--color-status-green-text)]" },
  yellow:  { bg: "bg-status-yellow-bg", text: "text-status-yellow-text", dot: "bg-[var(--color-status-yellow-text)]" },
  red:     { bg: "bg-status-red-bg",    text: "text-status-red-text",    dot: "bg-[var(--color-status-red-text)]" },
  purple:  { bg: "bg-purple-100 dark:bg-purple-900/30",  text: "text-purple-700 dark:text-purple-300",  dot: "bg-purple-600 dark:bg-purple-400" },
  orange:  { bg: "bg-status-orange-bg", text: "text-status-orange-text", dot: "bg-[var(--color-status-orange-text)]" },
};

const COLOR_OPTIONS = ["blue", "green", "yellow", "red", "purple", "orange"];

const CATEGORY_OPTIONS = [
  { value: "custom", label: "Custom" },
  { value: "reminder", label: "Reminder" },
  { value: "deadline", label: "Deadline" },
  { value: "meeting", label: "Meeting" },
  { value: "other", label: "Other" },
];

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseDate(s: string): Date {
  return new Date(s + "T00:00:00");
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function getMonthGrid(year: number, month: number): Date[][] {
  const firstDay = new Date(year, month, 1);
  const startDow = firstDay.getDay();
  const gridStart = new Date(year, month, 1 - startDow);
  const weeks: Date[][] = [];
  for (let w = 0; w < 6; w++) {
    const week: Date[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + w * 7 + d);
      week.push(date);
    }
    weeks.push(week);
  }
  return weeks;
}

function getWeekDates(date: Date): Date[] {
  const dow = date.getDay();
  const start = new Date(date);
  start.setDate(date.getDate() - dow);
  const days: Date[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    days.push(d);
  }
  return days;
}

function getEntityLink(source: EventSource, _entityType: string | null, entityId: number | null): string | null {
  if (!entityId) return null;
  if (source === "order_due" || source === "order_start") return `/orders/${entityId}`;
  if (source === "invoice_due" || source === "invoice_issue") return `/invoices/${entityId}`;
  if (source === "approval_sent" || source === "sew_out") return `/designs`;
  return null;
}

function formatTime12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`;
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6 AM to 10 PM

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function Calendar() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const currentUser = useAppStore((s) => s.currentUser);

  const initialDate = searchParams.get("date") ? parseDate(searchParams.get("date")!) : new Date();
  const initialView = (searchParams.get("view") as ViewMode) || "month";

  const [currentDate, setCurrentDate] = useState(initialDate);
  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [events, setEvents] = useState<AggregatedCalendarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "edit">("create");
  const [editingEventId, setEditingEventId] = useState<number | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<AggregatedCalendarItem | null>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(initialDate.getFullYear());
  const datePickerRef = useRef<HTMLDivElement>(null);

  // Form state
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formDate, setFormDate] = useState("");
  const [formEndDate, setFormEndDate] = useState("");
  const [formAllDay, setFormAllDay] = useState(true);
  const [formTime, setFormTime] = useState("");
  const [formEndTime, setFormEndTime] = useState("");
  const [formColor, setFormColor] = useState("blue");
  const [formCategory, setFormCategory] = useState("custom");

  const getDateRange = useCallback((): [string, string] => {
    if (viewMode === "month") {
      const grid = getMonthGrid(currentDate.getFullYear(), currentDate.getMonth());
      return [toDateStr(grid[0][0]), toDateStr(grid[5][6])];
    } else if (viewMode === "week") {
      const weekDays = getWeekDates(currentDate);
      return [toDateStr(weekDays[0]), toDateStr(weekDays[6])];
    } else {
      const ds = toDateStr(currentDate);
      return [ds, ds];
    }
  }, [currentDate, viewMode]);

  const loadEvents = useCallback(async () => {
    const [start, end] = getDateRange();
    const items = await calendarRepo.getAggregatedEvents(start, end);
    setEvents(items);
    setLoading(false);
  }, [getDateRange]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  // Navigation
  function navigatePrev() {
    const d = new Date(currentDate);
    if (viewMode === "month") d.setMonth(d.getMonth() - 1);
    else if (viewMode === "week") d.setDate(d.getDate() - 7);
    else d.setDate(d.getDate() - 1);
    setCurrentDate(d);
  }

  function navigateNext() {
    const d = new Date(currentDate);
    if (viewMode === "month") d.setMonth(d.getMonth() + 1);
    else if (viewMode === "week") d.setDate(d.getDate() + 7);
    else d.setDate(d.getDate() + 1);
    setCurrentDate(d);
  }

  function goToToday() {
    setCurrentDate(new Date());
  }

  function jumpToMonth(month: number) {
    const d = new Date(pickerYear, month, 1);
    setCurrentDate(d);
    setShowDatePicker(false);
  }

  function toggleDatePicker() {
    if (!showDatePicker) setPickerYear(currentDate.getFullYear());
    setShowDatePicker(!showDatePicker);
  }

  // Close date picker on outside click
  useEffect(() => {
    if (!showDatePicker) return;
    function handleClick(e: MouseEvent) {
      if (datePickerRef.current && !datePickerRef.current.contains(e.target as Node)) {
        setShowDatePicker(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showDatePicker]);

  // Event modal
  function openCreateModal(date?: string) {
    setModalMode("create");
    setEditingEventId(null);
    setFormTitle("");
    setFormDescription("");
    setFormDate(date || toDateStr(new Date()));
    setFormEndDate("");
    setFormAllDay(true);
    setFormTime("");
    setFormEndTime("");
    setFormColor("blue");
    setFormCategory("custom");
    setIsModalOpen(true);
    setSelectedEvent(null);
  }

  function openCreateModalWithTime(date: string, hour: number) {
    setModalMode("create");
    setEditingEventId(null);
    setFormTitle("");
    setFormDescription("");
    setFormDate(date);
    setFormEndDate("");
    setFormAllDay(false);
    setFormTime(`${String(hour).padStart(2, "0")}:00`);
    setFormEndTime(`${String(Math.min(hour + 1, 23)).padStart(2, "0")}:00`);
    setFormColor("blue");
    setFormCategory("custom");
    setIsModalOpen(true);
    setSelectedEvent(null);
  }

  async function openEditModal(eventId: number) {
    const ev = await calendarRepo.getById(eventId);
    if (!ev) return;
    setModalMode("edit");
    setEditingEventId(ev.id);
    setFormTitle(ev.title);
    setFormDescription(ev.description || "");
    setFormDate(ev.event_date);
    setFormEndDate(ev.event_end_date || "");
    setFormAllDay(ev.all_day === 1);
    setFormTime(ev.event_time || "");
    setFormEndTime(ev.event_end_time || "");
    setFormColor(ev.color);
    setFormCategory(ev.category);
    setIsModalOpen(true);
    setSelectedEvent(null);
  }

  async function handleSave() {
    if (!formTitle.trim() || !formDate) return;
    if (modalMode === "create") {
      const data: CalendarEventCreateData = {
        title: formTitle.trim(),
        description: formDescription.trim() || null,
        event_date: formDate,
        event_end_date: formEndDate || null,
        event_time: formAllDay ? null : formTime || null,
        event_end_time: formAllDay ? null : formEndTime || null,
        all_day: formAllDay ? 1 : 0,
        color: formColor,
        category: formCategory,
        created_by: currentUser?.id ?? null,
      };
      await calendarRepo.create(data);
    } else if (editingEventId) {
      const data: CalendarEventUpdateData = {
        title: formTitle.trim(),
        description: formDescription.trim() || null,
        event_date: formDate,
        event_end_date: formEndDate || null,
        event_time: formAllDay ? null : formTime || null,
        event_end_time: formAllDay ? null : formEndTime || null,
        all_day: formAllDay ? 1 : 0,
        color: formColor,
        category: formCategory,
      };
      await calendarRepo.update(editingEventId, data);
    }
    setIsModalOpen(false);
    loadEvents();
  }

  async function handleDelete(id: number) {
    await calendarRepo.remove(id);
    setSelectedEvent(null);
    loadEvents();
  }

  function handleEventClick(ev: AggregatedCalendarItem) {
    if (ev.source !== "custom") {
      const link = getEntityLink(ev.source, ev.linked_entity_type, ev.linked_entity_id);
      if (link) {
        setSelectedEvent(ev);
        return;
      }
    }
    setSelectedEvent(ev);
  }

  // Group events by date
  function getEventsForDate(dateStr: string): AggregatedCalendarItem[] {
    return events.filter((e) => {
      if (e.event_end_date && e.event_end_date > e.event_date) {
        return dateStr >= e.event_date && dateStr <= e.event_end_date;
      }
      return e.event_date === dateStr;
    });
  }

  // Header title
  function getHeaderTitle(): string {
    if (viewMode === "month") {
      return `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`;
    } else if (viewMode === "week") {
      const weekDays = getWeekDates(currentDate);
      const start = weekDays[0];
      const end = weekDays[6];
      if (start.getMonth() === end.getMonth()) {
        return `${MONTH_NAMES[start.getMonth()]} ${start.getDate()}–${end.getDate()}, ${start.getFullYear()}`;
      }
      return `${MONTH_NAMES[start.getMonth()]} ${start.getDate()} – ${MONTH_NAMES[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
    } else {
      return `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getDate()}, ${currentDate.getFullYear()}`;
    }
  }

  const today = new Date();

  if (loading) return <LoadingSpinner message="Loading calendar..." />;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 relative" ref={datePickerRef}>
          <CalendarIcon size={24} className="text-primary" />
          <button
            onClick={toggleDatePicker}
            className="text-2xl font-bold text-text flex items-center gap-1.5 hover:text-primary transition-colors cursor-pointer"
          >
            {getHeaderTitle()}
            <ChevronDown size={18} className={`transition-transform ${showDatePicker ? "rotate-180" : ""}`} />
          </button>

          {showDatePicker && (
            <div className="absolute top-full left-0 mt-2 bg-surface border border-border rounded-xl shadow-modal p-3 z-30 w-64">
              <div className="flex items-center justify-between mb-3">
                <button
                  onClick={() => setPickerYear(pickerYear - 1)}
                  className="p-1 rounded hover:bg-surface-alt cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="font-bold text-text">{pickerYear}</span>
                <button
                  onClick={() => setPickerYear(pickerYear + 1)}
                  className="p-1 rounded hover:bg-surface-alt cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {MONTH_NAMES_SHORT.map((m, i) => {
                  const isActive = currentDate.getMonth() === i && currentDate.getFullYear() === pickerYear;
                  const isCurrentMonth = new Date().getMonth() === i && new Date().getFullYear() === pickerYear;
                  return (
                    <button
                      key={m}
                      onClick={() => jumpToMonth(i)}
                      className={`px-2 py-1.5 text-sm rounded-lg cursor-pointer transition-colors ${
                        isActive
                          ? "bg-primary text-white font-medium"
                          : isCurrentMonth
                            ? "bg-surface-alt text-primary font-medium hover:bg-primary/10"
                            : "text-text hover:bg-surface-alt"
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* View Switcher */}
          <div className="flex rounded-lg border border-border overflow-hidden">
            {(["month", "week", "day"] as ViewMode[]).map((v) => (
              <button
                key={v}
                onClick={() => setViewMode(v)}
                className={`px-3 py-1.5 text-sm font-medium capitalize cursor-pointer transition-colors ${
                  viewMode === v
                    ? "bg-primary text-white"
                    : "bg-surface text-text-muted hover:bg-surface-alt"
                }`}
              >
                {v}
              </button>
            ))}
          </div>

          {/* Navigation */}
          <button onClick={goToToday} className="px-3 py-1.5 text-sm font-medium rounded-lg border border-border bg-surface hover:bg-surface-alt cursor-pointer">
            Today
          </button>
          <button onClick={navigatePrev} className="p-1.5 rounded-lg border border-border bg-surface hover:bg-surface-alt cursor-pointer">
            <ChevronLeft size={18} />
          </button>
          <button onClick={navigateNext} className="p-1.5 rounded-lg border border-border bg-surface hover:bg-surface-alt cursor-pointer">
            <ChevronRight size={18} />
          </button>

          {/* New Event */}
          <button
            onClick={() => openCreateModal()}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-white rounded-lg hover:bg-primary-hover cursor-pointer text-sm font-medium"
          >
            <Plus size={16} /> New Event
          </button>
        </div>
      </div>

      {/* Calendar Body */}
      {viewMode === "month" && (
        <MonthView
          currentDate={currentDate}
          today={today}
          getEventsForDate={getEventsForDate}
          onEventClick={handleEventClick}
          onDayClick={(date) => openCreateModal(date)}
          expandedDay={expandedDay}
          setExpandedDay={setExpandedDay}
        />
      )}
      {viewMode === "week" && (
        <WeekView
          currentDate={currentDate}
          today={today}
          getEventsForDate={getEventsForDate}
          onEventClick={handleEventClick}
          onDayClick={(date) => openCreateModal(date)}
          onHourClick={(date, hour) => openCreateModalWithTime(date, hour)}
        />
      )}
      {viewMode === "day" && (
        <DayView
          currentDate={currentDate}
          today={today}
          getEventsForDate={getEventsForDate}
          onEventClick={handleEventClick}
          onAddClick={() => openCreateModal(toDateStr(currentDate))}
          onHourClick={(date, hour) => openCreateModalWithTime(date, hour)}
        />
      )}

      {/* Event Detail Popover */}
      {selectedEvent && (
        <div className="fixed inset-0 z-40" onClick={() => setSelectedEvent(null)}>
          <div
            className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-surface rounded-xl border border-border p-4 w-80 shadow-modal z-50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className={`w-3 h-3 rounded-full ${(EVENT_COLORS[selectedEvent.color] || EVENT_COLORS.blue).dot}`} />
                <h3 className="font-semibold text-text">{selectedEvent.title}</h3>
              </div>
              <button onClick={() => setSelectedEvent(null)} className="text-text-muted hover:text-text cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <p className="text-sm text-text-muted mb-1">
              {selectedEvent.event_date}
              {selectedEvent.event_time
                ? ` ${formatTime12(selectedEvent.event_time)}${selectedEvent.event_end_time ? ` – ${formatTime12(selectedEvent.event_end_time)}` : ""}`
                : " (All day)"}
            </p>
            <p className="text-xs text-text-muted mb-3 capitalize">
              {selectedEvent.source.replace(/_/g, " ")} &middot; {selectedEvent.category}
            </p>
            <div className="flex items-center gap-2">
              {selectedEvent.source === "custom" && (
                <>
                  <button
                    onClick={() => openEditModal(selectedEvent.id)}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-border hover:bg-surface-alt cursor-pointer"
                  >
                    <Edit3 size={12} /> Edit
                  </button>
                  <button
                    onClick={() => handleDelete(selectedEvent.id)}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md text-status-red-text bg-status-red-bg hover:opacity-80 cursor-pointer"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </>
              )}
              {selectedEvent.source !== "custom" && selectedEvent.linked_entity_id && (
                <button
                  onClick={() => {
                    const link = getEntityLink(selectedEvent.source, selectedEvent.linked_entity_type, selectedEvent.linked_entity_id);
                    if (link) navigate(link);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-primary text-white hover:bg-primary-hover cursor-pointer"
                >
                  <ExternalLink size={12} /> View {selectedEvent.linked_entity_type?.replace(/_/g, " ")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setIsModalOpen(false)}>
          <div className="bg-surface rounded-xl border border-border p-5 w-[480px] max-h-[80vh] shadow-modal overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-text">
                {modalMode === "create" ? "New Event" : "Edit Event"}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="text-text-muted hover:text-text cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-3">
              {/* Title */}
              <div>
                <label className="block text-sm font-medium text-text mb-1">Title *</label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                  placeholder="Event title"
                  autoFocus
                />
              </div>

              {/* Date */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-text mb-1">Start Date *</label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text mb-1">End Date</label>
                  <input
                    type="date"
                    value={formEndDate}
                    onChange={(e) => setFormEndDate(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                  />
                </div>
              </div>

              {/* Time Toggle */}
              <div>
                <label className="block text-sm font-medium text-text mb-1">Time</label>
                <div className="flex rounded-lg border border-border overflow-hidden mb-2">
                  <button
                    type="button"
                    onClick={() => setFormAllDay(true)}
                    className={`flex-1 px-3 py-1.5 text-sm font-medium cursor-pointer transition-colors ${
                      formAllDay ? "bg-primary text-white" : "bg-surface text-text-muted hover:bg-surface-alt"
                    }`}
                  >
                    All Day
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormAllDay(false);
                      if (!formTime) {
                        const now = new Date();
                        const nextHour = Math.min(now.getHours() + 1, 22);
                        setFormTime(`${String(nextHour).padStart(2, "0")}:00`);
                        setFormEndTime(`${String(Math.min(nextHour + 1, 23)).padStart(2, "0")}:00`);
                      }
                    }}
                    className={`flex-1 px-3 py-1.5 text-sm font-medium cursor-pointer transition-colors ${
                      !formAllDay ? "bg-primary text-white" : "bg-surface text-text-muted hover:bg-surface-alt"
                    }`}
                  >
                    Set Time
                  </button>
                </div>
                <div className={`grid grid-cols-2 gap-3 transition-opacity ${formAllDay ? "opacity-40 pointer-events-none" : ""}`}>
                  <div>
                    <label className="block text-xs text-text-muted mb-1">Start Time</label>
                    <input
                      type="time"
                      value={formTime}
                      onChange={(e) => setFormTime(e.target.value)}
                      className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-text-muted mb-1">End Time</label>
                    <input
                      type="time"
                      value={formEndTime}
                      onChange={(e) => setFormEndTime(e.target.value)}
                      className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Color */}
              <div>
                <label className="block text-sm font-medium text-text mb-1">Color</label>
                <div className="flex gap-2">
                  {COLOR_OPTIONS.map((c) => {
                    const colors = EVENT_COLORS[c] || EVENT_COLORS.blue;
                    return (
                      <button
                        key={c}
                        onClick={() => setFormColor(c)}
                        className={`w-8 h-8 rounded-full ${colors.dot} cursor-pointer transition-all ${
                          formColor === c ? "ring-2 ring-offset-2 ring-primary" : "opacity-60 hover:opacity-100"
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Category */}
              <div>
                <label className="block text-sm font-medium text-text mb-1">Category</label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm"
                >
                  {CATEGORY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>

              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-text mb-1">Description</label>
                <textarea
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  rows={3}
                  className="w-full border border-border rounded-lg px-3 py-2 bg-surface text-text text-sm resize-none"
                  placeholder="Optional description..."
                />
              </div>
            </div>

            {/* Buttons */}
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-border hover:bg-surface-alt cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={!formTitle.trim() || !formDate}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-primary text-white hover:bg-primary-hover cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {modalMode === "create" ? "Create Event" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Event Pill
// ---------------------------------------------------------------------------

function EventPill({ event, onClick }: { event: AggregatedCalendarItem; onClick: () => void }) {
  const colors = EVENT_COLORS[event.color] || EVENT_COLORS.blue;
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`w-full text-left px-1.5 py-0.5 rounded text-xs font-medium truncate cursor-pointer ${colors.bg} ${colors.text} hover:opacity-80 transition-opacity`}
      title={event.title}
    >
      {event.event_time && <span className="mr-1 opacity-70">{event.event_time.slice(0, 5)}</span>}
      {event.title}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Month View
// ---------------------------------------------------------------------------

function MonthView({
  currentDate,
  today,
  getEventsForDate,
  onEventClick,
  onDayClick,
  expandedDay,
  setExpandedDay,
}: {
  currentDate: Date;
  today: Date;
  getEventsForDate: (dateStr: string) => AggregatedCalendarItem[];
  onEventClick: (ev: AggregatedCalendarItem) => void;
  onDayClick: (date: string) => void;
  expandedDay: string | null;
  setExpandedDay: (day: string | null) => void;
}) {
  const grid = getMonthGrid(currentDate.getFullYear(), currentDate.getMonth());

  return (
    <div className="border border-border rounded-xl overflow-hidden bg-surface">
      {/* Day headers */}
      <div className="grid grid-cols-7 border-b border-border">
        {DAY_NAMES.map((d) => (
          <div key={d} className="px-2 py-2 text-xs font-semibold text-text-muted text-center bg-surface-alt">
            {d}
          </div>
        ))}
      </div>

      {/* Weeks */}
      {grid.map((week, wi) => (
        <div key={wi} className="grid grid-cols-7 border-b border-border last:border-b-0" style={{ minHeight: "100px" }}>
          {week.map((date, di) => {
            const dateStr = toDateStr(date);
            const dayEvents = getEventsForDate(dateStr);
            const isCurrentMonth = date.getMonth() === currentDate.getMonth();
            const isToday = isSameDay(date, today);
            const maxVisible = 3;
            const overflow = dayEvents.length - maxVisible;

            return (
              <div
                key={di}
                className={`relative border-r border-border last:border-r-0 p-1 cursor-pointer transition-colors hover:bg-surface-alt/50 ${
                  !isCurrentMonth ? "opacity-40" : ""
                }`}
                onClick={() => onDayClick(dateStr)}
              >
                <div className={`text-xs font-medium mb-1 w-6 h-6 flex items-center justify-center rounded-full ${
                  isToday ? "bg-primary text-white" : "text-text"
                }`}>
                  {date.getDate()}
                </div>
                <div className="space-y-0.5">
                  {dayEvents.slice(0, maxVisible).map((ev) => (
                    <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => onEventClick(ev)} />
                  ))}
                  {overflow > 0 && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setExpandedDay(expandedDay === dateStr ? null : dateStr); }}
                      className="text-xs text-text-muted hover:text-primary font-medium cursor-pointer px-1"
                    >
                      +{overflow} more
                    </button>
                  )}
                </div>

                {/* Expanded day popover */}
                {expandedDay === dateStr && dayEvents.length > maxVisible && (
                  <div
                    className="absolute top-full left-0 z-30 bg-surface border border-border rounded-lg shadow-modal p-2 min-w-[180px] space-y-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="text-xs font-semibold text-text-muted mb-1 px-1">
                      {MONTH_NAMES[date.getMonth()]} {date.getDate()}
                    </div>
                    {dayEvents.map((ev) => (
                      <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => { onEventClick(ev); setExpandedDay(null); }} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Week View
// ---------------------------------------------------------------------------

function WeekView({
  currentDate,
  today,
  getEventsForDate,
  onEventClick,
  onDayClick,
  onHourClick,
}: {
  currentDate: Date;
  today: Date;
  getEventsForDate: (dateStr: string) => AggregatedCalendarItem[];
  onEventClick: (ev: AggregatedCalendarItem) => void;
  onDayClick: (date: string) => void;
  onHourClick: (date: string, hour: number) => void;
}) {
  const weekDays = getWeekDates(currentDate);

  return (
    <div className="border border-border rounded-xl overflow-hidden bg-surface">
      {/* Scrollable container — headers inside so columns align with scrollbar */}
      <div className="overflow-y-auto" style={{ maxHeight: "600px" }}>
      {/* Day headers */}
      <div className="grid grid-cols-[60px_repeat(7,1fr)] border-b border-border sticky top-0 z-10">
        <div className="bg-surface-alt" />
        {weekDays.map((d, i) => {
          const isToday = isSameDay(d, today);
          return (
            <div key={i} className="px-2 py-2 text-center bg-surface-alt border-l border-border">
              <div className="text-xs font-semibold text-text-muted">{DAY_NAMES[d.getDay()]}</div>
              <div className={`text-lg font-bold mt-0.5 w-8 h-8 mx-auto flex items-center justify-center rounded-full ${
                isToday ? "bg-primary text-white" : "text-text"
              }`}>
                {d.getDate()}
              </div>
            </div>
          );
        })}
      </div>

      {/* All-day events row */}
      <div className="grid grid-cols-[60px_repeat(7,1fr)] border-b border-border sticky top-[60px] z-10">
        <div className="text-xs text-text-muted flex items-center justify-center bg-surface-alt">
          All day
        </div>
        {weekDays.map((d, i) => {
          const dateStr = toDateStr(d);
          const allDayEvents = getEventsForDate(dateStr).filter((e) => e.all_day === 1);
          return (
            <div
              key={i}
              className="border-l border-border p-1 min-h-[40px] cursor-pointer hover:bg-surface-alt/50 bg-surface"
              onClick={() => onDayClick(dateStr)}
            >
              <div className="space-y-0.5">
                {allDayEvents.slice(0, 3).map((ev) => (
                  <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => onEventClick(ev)} />
                ))}
                {allDayEvents.length > 3 && (
                  <span className="text-xs text-text-muted px-1">+{allDayEvents.length - 3} more</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Hourly grid */}
        {HOURS.map((hour) => (
          <div key={hour} className="grid grid-cols-[60px_repeat(7,1fr)] border-b border-border last:border-b-0">
            <div className="text-xs text-text-muted text-right pr-2 py-2 bg-surface-alt">
              {hour === 0 ? "12 AM" : hour < 12 ? `${hour} AM` : hour === 12 ? "12 PM" : `${hour - 12} PM`}
            </div>
            {weekDays.map((d, i) => {
              const dateStr = toDateStr(d);
              const timedEvents = getEventsForDate(dateStr).filter((e) => {
                if (e.all_day === 1 || !e.event_time) return false;
                const eventHour = parseInt(e.event_time.split(":")[0], 10);
                return eventHour === hour;
              });
              return (
                <div
                  key={i}
                  className="border-l border-border min-h-[48px] p-0.5 cursor-pointer hover:bg-surface-alt/50"
                  onClick={() => onHourClick(dateStr, hour)}
                >
                  {timedEvents.map((ev) => (
                    <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => onEventClick(ev)} />
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day View
// ---------------------------------------------------------------------------

function DayView({
  currentDate,
  today,
  getEventsForDate,
  onEventClick,
  onAddClick,
  onHourClick,
}: {
  currentDate: Date;
  today: Date;
  getEventsForDate: (dateStr: string) => AggregatedCalendarItem[];
  onEventClick: (ev: AggregatedCalendarItem) => void;
  onAddClick: () => void;
  onHourClick: (date: string, hour: number) => void;
}) {
  const dateStr = toDateStr(currentDate);
  const dayEvents = getEventsForDate(dateStr);
  const allDayEvents = dayEvents.filter((e) => e.all_day === 1);
  const isToday = isSameDay(currentDate, today);

  return (
    <div className="border border-border rounded-xl overflow-hidden bg-surface">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-surface-alt border-b border-border">
        <div className="flex items-center gap-3">
          <div className={`text-2xl font-bold w-10 h-10 flex items-center justify-center rounded-full ${
            isToday ? "bg-primary text-white" : "text-text"
          }`}>
            {currentDate.getDate()}
          </div>
          <div>
            <div className="text-sm font-semibold text-text">{DAY_NAMES[currentDate.getDay()]}</div>
            <div className="text-xs text-text-muted">{MONTH_NAMES[currentDate.getMonth()]} {currentDate.getFullYear()}</div>
          </div>
        </div>
        <button
          onClick={onAddClick}
          className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-primary text-white hover:bg-primary-hover cursor-pointer"
        >
          <Plus size={14} /> Add
        </button>
      </div>

      {/* All-day events */}
      {allDayEvents.length > 0 && (
        <div className="px-4 py-2 border-b border-border bg-surface-alt/50">
          <div className="text-xs font-semibold text-text-muted mb-1">All Day</div>
          <div className="space-y-1">
            {allDayEvents.map((ev) => (
              <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => onEventClick(ev)} />
            ))}
          </div>
        </div>
      )}

      {/* Hourly grid */}
      <div className="overflow-y-auto" style={{ maxHeight: "600px" }}>
        {HOURS.map((hour) => {
          const timedEvents = dayEvents.filter((e) => {
            if (e.all_day === 1 || !e.event_time) return false;
            const eventHour = parseInt(e.event_time.split(":")[0], 10);
            return eventHour === hour;
          });
          return (
            <div key={hour} className="flex border-b border-border last:border-b-0">
              <div className="w-16 flex-shrink-0 text-xs text-text-muted text-right pr-3 py-3 bg-surface-alt">
                {hour === 0 ? "12 AM" : hour < 12 ? `${hour} AM` : hour === 12 ? "12 PM" : `${hour - 12} PM`}
              </div>
              <div
                className="flex-1 min-h-[48px] p-1 border-l border-border cursor-pointer hover:bg-surface-alt/50"
                onClick={() => onHourClick(dateStr, hour)}
              >
                {timedEvents.map((ev) => (
                  <EventPill key={`${ev.source}-${ev.id}`} event={ev} onClick={() => onEventClick(ev)} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
