import { useState, useRef, useCallback, useEffect } from "react";
import { Bot, Minus, Maximize2, Minimize2, X, GripVertical, AlertTriangle } from "lucide-react";
import { useAppStore } from "../lib/store";
import { AIChat } from "./AIChat";
import { settingsRepo } from "../lib/repositories";

import {
  shouldShowBudgetBadge,
  getBudgetStatusColor,
  getBudgetStatusLabel,
  formatTokenCount,
} from "../lib/ai/budgetSync";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PanelGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_GEOMETRY: PanelGeometry = { x: -1, y: -1, w: 480, h: 600 };
const MIN_W = 360;
const MIN_H = 400;
const SETTINGS_KEY = "ai_panel_geometry";

type ResizeEdge =
  | "n" | "s" | "e" | "w"
  | "ne" | "nw" | "se" | "sw";

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

async function loadGeometry(): Promise<PanelGeometry> {
  try {
    const raw = await settingsRepo.get(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { ...DEFAULT_GEOMETRY };
}

async function saveGeometry(g: PanelGeometry) {
  try {
    await settingsRepo.set(SETTINGS_KEY, JSON.stringify(g));
  } catch { /* ignore */ }
}

function clampGeometry(g: PanelGeometry): PanelGeometry {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.max(MIN_W, Math.min(g.w, vw - 32));
  const h = Math.max(MIN_H, Math.min(g.h, vh - 32));
  // Default position: bottom-right corner with padding
  let x = g.x < 0 ? vw - w - 24 : g.x;
  let y = g.y < 0 ? vh - h - 24 : g.y;
  // Keep on screen
  x = Math.max(0, Math.min(x, vw - 64));
  y = Math.max(0, Math.min(y, vh - 40));
  return { x, y, w, h };
}

// ---------------------------------------------------------------------------
// FAB (Floating Action Button)
// ---------------------------------------------------------------------------

export function AIFab() {
  const open = useAppStore((s) => s.aiChatOpen);
  const toggleAiChat = useAppStore((s) => s.toggleAiChat);

  if (open) return null;

  return (
    <button
      onClick={toggleAiChat}
      className="fixed bottom-6 right-6 z-30 w-12 h-12 rounded-full bg-primary text-white shadow-lg
                 hover:bg-primary-hover active:scale-95 transition-all duration-150
                 flex items-center justify-center print:hidden cursor-pointer
                 hover:shadow-xl"
      title="AI Assistant (Ctrl+J)"
      aria-label="Open AI Assistant"
    >
      <Bot size={22} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Floating Panel
// ---------------------------------------------------------------------------

export function AIFloatingPanel() {
  const open = useAppStore((s) => s.aiChatOpen);
  const { entityType, entityId } = useAppStore((s) => s.aiChatContext);
  const closeAiChat = useAppStore((s) => s.closeAiChat);
  const aiBudget = useAppStore((s) => s.aiBudget);

  const [geo, setGeo] = useState<PanelGeometry>(() => clampGeometry(DEFAULT_GEOMETRY));
  const [minimized, setMinimized] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [visible, setVisible] = useState(false);

  const geoBeforeMax = useRef<PanelGeometry>(geo);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; startGeoX: number; startGeoY: number } | null>(null);
  const resizeRef = useRef<{ edge: ResizeEdge; startX: number; startY: number; startGeo: PanelGeometry } | null>(null);
  // Store cleanup functions so we can tear down stale listeners on re-drag or unmount
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  // Load persisted geometry on mount
  useEffect(() => {
    loadGeometry().then((g) => {
      setGeo(clampGeometry(g));
      setLoaded(true);
    });
  }, []);

  // Animate in/out
  useEffect(() => {
    if (open && loaded) {
      // Small delay so the transform origin can be applied before transition
      requestAnimationFrame(() => setVisible(true));
    } else {
      setVisible(false);
    }
  }, [open, loaded]);

  // Persist on geometry change (debounced)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveGeometry(geo), 400);
  }, [geo, loaded]);

  // Reclamp on window resize
  useEffect(() => {
    function onResize() {
      setGeo((prev) => clampGeometry(prev));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Cleanup drag/resize listeners on unmount (panel closed mid-drag)
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      resizeCleanupRef.current?.();
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Drag logic
  // ---------------------------------------------------------------------------

  const onDragStart = useCallback((e: React.MouseEvent) => {
    if (isMaximized) return;
    e.preventDefault();
    // Tear down any stale drag listeners from a previous interrupted drag
    dragCleanupRef.current?.();
    // Capture start values into locals — immune to ref being nulled by concurrent events
    const startX = e.clientX;
    const startY = e.clientY;
    const startGeoX = geo.x;
    const startGeoY = geo.y;
    dragRef.current = { startX, startY, startGeoX, startGeoY };
    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setGeo((prev) => clampGeometry({ ...prev, x: startGeoX + dx, y: startGeoY + dy }));
    };
    const cleanup = () => {
      dragRef.current = null;
      dragCleanupRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  }, [geo.x, geo.y, isMaximized]);

  // ---------------------------------------------------------------------------
  // Resize logic
  // ---------------------------------------------------------------------------

  const onResizeStart = useCallback((edge: ResizeEdge, e: React.MouseEvent) => {
    if (isMaximized) return;
    e.preventDefault();
    e.stopPropagation();
    // Tear down any stale resize listeners from a previous interrupted resize
    resizeCleanupRef.current?.();
    // Capture start values into locals
    const startX = e.clientX;
    const startY = e.clientY;
    const sg = { ...geo };
    resizeRef.current = { edge, startX, startY, startGeo: sg };
    const onMove = (ev: MouseEvent) => {
      if (!resizeRef.current) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let { x, y, w, h } = sg;

      if (edge.includes("e")) w = sg.w + dx;
      if (edge.includes("w")) { w = sg.w - dx; x = sg.x + dx; }
      if (edge.includes("s")) h = sg.h + dy;
      if (edge.includes("n")) { h = sg.h - dy; y = sg.y + dy; }

      setGeo(clampGeometry({ x, y, w: Math.max(MIN_W, w), h: Math.max(MIN_H, h) }));
    };
    const cleanup = () => {
      resizeRef.current = null;
      resizeCleanupRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  }, [geo, isMaximized]);

  // ---------------------------------------------------------------------------
  // Maximize / minimize
  // ---------------------------------------------------------------------------

  function toggleMaximize() {
    if (isMaximized) {
      setGeo(geoBeforeMax.current);
      setIsMaximized(false);
    } else {
      geoBeforeMax.current = geo;
      setGeo({ x: 16, y: 16, w: window.innerWidth - 32, h: window.innerHeight - 32 });
      setIsMaximized(true);
    }
    setMinimized(false);
  }

  function toggleMinimize() {
    setMinimized((prev) => !prev);
    setIsMaximized(false);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (!open) return null;

  const resizeEdges: { edge: ResizeEdge; className: string; cursor: string }[] = [
    { edge: "n",  className: "top-0 left-2 right-2 h-1.5",          cursor: "ns-resize" },
    { edge: "s",  className: "bottom-0 left-2 right-2 h-1.5",       cursor: "ns-resize" },
    { edge: "e",  className: "top-2 bottom-2 right-0 w-1.5",        cursor: "ew-resize" },
    { edge: "w",  className: "top-2 bottom-2 left-0 w-1.5",         cursor: "ew-resize" },
    { edge: "ne", className: "top-0 right-0 w-3 h-3",               cursor: "nesw-resize" },
    { edge: "nw", className: "top-0 left-0 w-3 h-3",                cursor: "nwse-resize" },
    { edge: "se", className: "bottom-0 right-0 w-3 h-3",            cursor: "nwse-resize" },
    { edge: "sw", className: "bottom-0 left-0 w-3 h-3",             cursor: "nesw-resize" },
  ];

  return (
    <div
      ref={panelRef}
      className={`fixed z-40 print:hidden flex flex-col
                  bg-surface border border-border rounded-xl
                  transition-all duration-200 ease-out
                  ${visible ? "opacity-100 scale-100" : "opacity-0 scale-95 pointer-events-none"}`}
      style={{
        left: geo.x,
        top: geo.y,
        width: geo.w,
        height: minimized ? "auto" : geo.h,
        boxShadow: "var(--shadow-modal), rgba(0,0,0,0.08) 0px 8px 32px",
        transformOrigin: "bottom right",
      }}
      role="complementary"
      aria-label="AI Assistant"
    >
      {/* Title bar */}
      <div
        className="flex items-center gap-2 px-3 py-2 border-b border-border rounded-t-xl select-none shrink-0
                   bg-surface-alt/60 backdrop-blur-sm"
        onMouseDown={onDragStart}
        style={{ cursor: isMaximized ? "default" : "move" }}
      >
        <GripVertical size={14} className="text-text-muted/50 shrink-0" />
        <Bot size={16} className="text-primary shrink-0" />
        <span className="text-xs font-semibold text-text flex-1 truncate">
          AI Assistant
        </span>
        {entityType && (
          <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-full capitalize shrink-0">
            {entityType}
            {entityId ? ` #${entityId}` : ""}
          </span>
        )}
        {/* Budget status badge */}
        {aiBudget && shouldShowBudgetBadge(aiBudget.status) && (
          <span
            className={`flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${getBudgetStatusColor(aiBudget.status)} ${
              aiBudget.status === "hard_cap" || aiBudget.status === "soft_cap"
                ? "bg-danger/10"
                : aiBudget.status === "warning_90"
                  ? "bg-orange-500/10"
                  : "bg-warning/10"
            }`}
            title={`AI Budget: ${formatTokenCount(aiBudget.used)} / ${formatTokenCount(aiBudget.budget)} tokens — ${getBudgetStatusLabel(aiBudget.status)}`}
          >
            {(aiBudget.status === "hard_cap" || aiBudget.status === "soft_cap") && (
              <AlertTriangle size={10} />
            )}
            {getBudgetStatusLabel(aiBudget.status)}
          </span>
        )}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={toggleMinimize}
            className="p-1 rounded hover:bg-border/50 text-text-muted hover:text-text transition-colors cursor-pointer"
            title={minimized ? "Restore" : "Minimize"}
          >
            <Minus size={13} />
          </button>
          <button
            onClick={toggleMaximize}
            className="p-1 rounded hover:bg-border/50 text-text-muted hover:text-text transition-colors cursor-pointer"
            title={isMaximized ? "Restore" : "Maximize"}
          >
            {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            onClick={closeAiChat}
            className="p-1 rounded hover:bg-danger/10 text-text-muted hover:text-danger transition-colors cursor-pointer"
            title="Close (Ctrl+J)"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Body — holds the AIChat component */}
      {!minimized && (
        <div className="flex-1 min-h-0 overflow-hidden rounded-b-xl">
          <AIChat
            entityType={entityType}
            entityId={entityId}
            onClose={closeAiChat}
          />
        </div>
      )}

      {/* Resize handles */}
      {!minimized && !isMaximized && resizeEdges.map(({ edge, className, cursor }) => (
        <div
          key={edge}
          className={`absolute ${className}`}
          style={{ cursor }}
          onMouseDown={(e) => onResizeStart(edge, e)}
        />
      ))}
    </div>
  );
}
