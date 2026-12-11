import { useState, useEffect, useRef, useCallback } from "react";
import {
  X,
  Trash2,
  Download,
  ChevronDown,
  ChevronRight,
  Search,
  Filter,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import {
  debugLog,
  type LogEntry,
  type LogLevel,
  type LogCategory,
} from "../lib/debugLogger";
import { useAppStore } from "../lib/store";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const LEVEL_COLORS: Record<LogLevel, string> = {
  DEBUG: "text-gray-400",
  INFO: "text-blue-400",
  WARN: "text-amber-400",
  ERROR: "text-red-400",
};

const LEVEL_BG: Record<LogLevel, string> = {
  DEBUG: "bg-gray-500/10",
  INFO: "bg-blue-500/10",
  WARN: "bg-amber-500/10",
  ERROR: "bg-red-500/10",
};

const CATEGORY_BADGE: Record<LogCategory, string> = {
  AI: "bg-purple-500/20 text-purple-300",
  CUSTOMER_FINDER: "bg-teal-500/20 text-teal-300",
  SKILL: "bg-indigo-500/20 text-indigo-300",
  API: "bg-cyan-500/20 text-cyan-300",
  SYSTEM: "bg-gray-500/20 text-gray-300",
};

const ALL_LEVELS: LogLevel[] = ["DEBUG", "INFO", "WARN", "ERROR"];
const ALL_CATEGORIES: LogCategory[] = [
  "AI",
  "CUSTOMER_FINDER",
  "SKILL",
  "API",
  "SYSTEM",
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  const s = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${h}:${m}:${s}.${ms}`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function DebugConsole() {
  const toggleDebugConsole = useAppStore((s) => s.toggleDebugConsole);
  const [entries, setEntries] = useState<LogEntry[]>(() =>
    debugLog.getEntries()
  );
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [levelFilter, setLevelFilter] = useState<LogLevel | "ALL">("ALL");
  const [categoryFilter, setCategoryFilter] = useState<LogCategory | "ALL">(
    "ALL"
  );
  const [showFilters, setShowFilters] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [panelHeight, setPanelHeight] = useState(320);
  const [isDragging, setIsDragging] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Subscribe to new log entries
  useEffect(() => {
    const unsubscribe = debugLog.subscribe(() => {
      setEntries(debugLog.getEntries());
    });
    return unsubscribe;
  }, []);

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [entries, autoScroll]);

  // Drag-to-resize logic
  useEffect(() => {
    if (!isDragging) return;

    const onMouseMove = (e: MouseEvent) => {
      const newHeight = Math.min(600, Math.max(150, window.innerHeight - e.clientY));
      setPanelHeight(newHeight);
    };

    const onMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [isDragging]);

  const handleClear = useCallback(() => {
    debugLog.clearLogs();
    setEntries([]);
    setExpandedId(null);
  }, []);

  const handleExport = useCallback(async () => {
    try {
      const json = debugLog.exportLogs();
      const defaultName = `aimbroidery-debug-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`;

      const savePath = await save({
        defaultPath: defaultName,
        filters: [{ name: "JSON Files", extensions: ["json"] }],
      });

      if (!savePath) return;

      const tempName = `_debug_export_temp.json`;
      const encoder = new TextEncoder();
      await writeFile(tempName, encoder.encode(json), { baseDir: BaseDirectory.AppData });

      const base = await appDataDir();
      const source = await join(base, tempName);
      await invoke("copy_file_to", { source, destination: savePath });
    } catch (err) {
      console.error("Debug export failed:", err);
    }
  }, []);

  // Filter entries
  const filtered = entries.filter((e) => {
    if (levelFilter !== "ALL" && e.level !== levelFilter) return false;
    if (categoryFilter !== "ALL" && e.category !== categoryFilter) return false;
    if (
      searchTerm &&
      !e.message.toLowerCase().includes(searchTerm.toLowerCase())
    )
      return false;
    return true;
  });

  return (
    <div className="fixed bottom-0 left-56 right-0 z-50 flex flex-col bg-[#1e1e2e] text-[#cdd6f4] border-t border-[#45475a] shadow-2xl"
      style={{ height: panelHeight }}
      role="region"
      aria-label="Debug Console"
    >
      {/* Drag handle for resizing */}
      <div
        className="h-1.5 cursor-row-resize bg-[#181825] hover:bg-[#45475a] transition-colors shrink-0 flex items-center justify-center"
        onMouseDown={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
      >
        <div className="w-8 h-0.5 rounded-full bg-[#6c7086]" />
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#45475a] bg-[#181825] shrink-0">
        <span className="text-xs font-semibold tracking-wide text-[#a6adc8] uppercase select-none">
          Debug Console
        </span>

        <span className="text-[10px] text-[#6c7086] ml-1">
          {filtered.length}/{entries.length}
        </span>

        {/* Search */}
        <div className="flex items-center gap-1 ml-3 bg-[#313244] rounded px-2 py-0.5">
          <Search size={12} className="text-[#6c7086]" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search logs..."
            className="bg-transparent text-xs text-[#cdd6f4] outline-none w-40 placeholder:text-[#6c7086]"
          />
        </div>

        {/* Filter toggle */}
        <button
          onClick={() => setShowFilters(!showFilters)}
          className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded cursor-pointer transition-colors ${
            showFilters || levelFilter !== "ALL" || categoryFilter !== "ALL"
              ? "bg-[#45475a] text-[#cdd6f4]"
              : "text-[#6c7086] hover:text-[#cdd6f4]"
          }`}
        >
          <Filter size={12} />
          Filters
        </button>

        <div className="flex-1" />

        {/* Auto-scroll toggle */}
        <label className="flex items-center gap-1 text-[10px] text-[#6c7086] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="w-3 h-3 accent-blue-500"
          />
          Auto-scroll
        </label>

        {/* Actions */}
        <button
          onClick={handleExport}
          className="text-[#6c7086] hover:text-[#cdd6f4] transition-colors cursor-pointer"
          title="Export logs as JSON"
          aria-label="Export logs as JSON"
        >
          <Download size={14} />
        </button>
        <button
          onClick={handleClear}
          className="text-[#6c7086] hover:text-red-400 transition-colors cursor-pointer"
          title="Clear logs"
          aria-label="Clear logs"
        >
          <Trash2 size={14} />
        </button>
        <button
          onClick={toggleDebugConsole}
          className="text-[#6c7086] hover:text-[#cdd6f4] transition-colors cursor-pointer"
          title="Close debug console"
          aria-label="Close debug console"
        >
          <X size={14} />
        </button>
      </div>

      {/* Filter bar */}
      {showFilters && (
        <div className="flex items-center gap-3 px-3 py-1.5 border-b border-[#45475a] bg-[#181825] text-xs shrink-0">
          <span className="text-[#6c7086]">Level:</span>
          <div className="flex gap-1">
            {(["ALL", ...ALL_LEVELS] as const).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  levelFilter === lvl
                    ? "bg-[#45475a] text-[#cdd6f4]"
                    : "text-[#6c7086] hover:text-[#cdd6f4]"
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <span className="text-[#45475a]">|</span>

          <span className="text-[#6c7086]">Category:</span>
          <div className="flex gap-1">
            {(["ALL", ...ALL_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  categoryFilter === cat
                    ? "bg-[#45475a] text-[#cdd6f4]"
                    : "text-[#6c7086] hover:text-[#cdd6f4]"
                }`}
              >
                {cat === "CUSTOMER_FINDER" ? "FINDER" : cat}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Log entries */}
      <div className="flex-1 overflow-y-auto font-mono text-xs">
        {filtered.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[#6c7086]">
            {entries.length === 0
              ? "No log entries yet. Interact with AI or Customer Finder to see activity."
              : "No entries match the current filters."}
          </div>
        ) : (
          filtered.map((entry) => (
            <div key={entry.id} className={`border-b border-[#313244] ${LEVEL_BG[entry.level]}`}>
              {/* Main row */}
              <div
                className="flex items-start gap-2 px-3 py-1 cursor-pointer hover:bg-white/5 transition-colors"
                onClick={() =>
                  setExpandedId(expandedId === entry.id ? null : entry.id)
                }
              >
                {/* Expand indicator */}
                {entry.metadata ? (
                  expandedId === entry.id ? (
                    <ChevronDown size={12} className="text-[#6c7086] mt-0.5 shrink-0" />
                  ) : (
                    <ChevronRight size={12} className="text-[#6c7086] mt-0.5 shrink-0" />
                  )
                ) : (
                  <span className="w-3 shrink-0" />
                )}

                {/* Timestamp */}
                <span className="text-[#6c7086] shrink-0 tabular-nums">
                  {formatTime(entry.timestamp)}
                </span>

                {/* Level */}
                <span className={`w-12 shrink-0 font-semibold ${LEVEL_COLORS[entry.level]}`}>
                  {entry.level}
                </span>

                {/* Category badge */}
                <span
                  className={`px-1.5 py-0 rounded text-[10px] font-medium shrink-0 ${CATEGORY_BADGE[entry.category]}`}
                >
                  {entry.category === "CUSTOMER_FINDER" ? "FINDER" : entry.category}
                </span>

                {/* Message */}
                <span className="text-[#cdd6f4] break-all">{entry.message}</span>
              </div>

              {/* Expanded metadata */}
              {expandedId === entry.id && entry.metadata && (
                <div className="px-3 py-2 ml-8 mr-3 mb-1 rounded bg-[#11111b] text-[#a6adc8] overflow-x-auto">
                  <pre className="whitespace-pre-wrap text-[11px]">
                    {JSON.stringify(entry.metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
