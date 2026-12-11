import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";

interface Shortcut {
  keys: string;
  label: string;
  action: () => void;
}

const CHORD_TIMEOUT = 800; // ms to wait for second key

/**
 * Global keyboard shortcuts with two-key chord support (g+o, n+c, etc.)
 * Returns showHelp state and a toggle for the help panel.
 */
export function useKeyboardShortcuts(_deps: {
  openSearch: () => void;
  toggleAiChat?: () => void;
  toggleDebugConsole?: () => void;
}) {
  const navigate = useNavigate();
  const [showHelp, setShowHelp] = useState(false);
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const shortcuts: Shortcut[] = [
    // Navigation (g + key)
    { keys: "g d", label: "Go to Dashboard", action: () => navigate("/") },
    { keys: "g o", label: "Go to Orders", action: () => navigate("/orders") },
    { keys: "g p", label: "Go to Production", action: () => navigate("/production") },
    { keys: "g c", label: "Go to Customers", action: () => navigate("/customers") },
    { keys: "g e", label: "Go to Designs", action: () => navigate("/designs") },
    { keys: "g t", label: "Go to Inventory", action: () => navigate("/thread-inventory") },
    { keys: "g i", label: "Go to Invoices", action: () => navigate("/invoices") },
    { keys: "g r", label: "Go to Reports", action: () => navigate("/reports") },
    { keys: "g k", label: "Go to Tasks", action: () => navigate("/tasks") },
    { keys: "g s", label: "Go to Settings", action: () => navigate("/settings") },
    { keys: "g h", label: "Go to User Guide", action: () => navigate("/user-guide") },
    ..._deps.toggleAiChat ? [{ keys: "g a", label: "Toggle AI Assistant", action: _deps.toggleAiChat }] : [],
    // Create new (n + key)
    { keys: "n o", label: "New Order", action: () => navigate("/orders/new") },
    { keys: "n c", label: "New Customer", action: () => navigate("/customers/new") },
    { keys: "n e", label: "New Design", action: () => navigate("/designs/new") },
    { keys: "n i", label: "New Invoice", action: () => navigate("/invoices/new") },
  ];

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    // Don't trigger shortcuts when typing in inputs
    const target = e.target as HTMLElement;
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable
    ) {
      return;
    }

    // Ctrl+J for AI chat toggle
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j" && _deps.toggleAiChat) {
      e.preventDefault();
      _deps.toggleAiChat();
      return;
    }

    // Ctrl+D for debug console toggle
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && _deps.toggleDebugConsole) {
      e.preventDefault();
      _deps.toggleDebugConsole();
      return;
    }

    // Ctrl/Cmd+K for search is handled in Layout already
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.toLowerCase();

    // Toggle help with ?
    if (key === "?" || (e.shiftKey && key === "/")) {
      e.preventDefault();
      setShowHelp((prev) => !prev);
      return;
    }

    // Escape closes help
    if (key === "escape" && showHelp) {
      setShowHelp(false);
      return;
    }

    // Two-key chord handling
    if (pendingRef.current) {
      const chord = `${pendingRef.current} ${key}`;
      pendingRef.current = null;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }

      const match = shortcuts.find((s) => s.keys === chord);
      if (match) {
        e.preventDefault();
        setShowHelp(false);
        match.action();
      }
      return;
    }

    // Start a chord with g or n
    if (key === "g" || key === "n") {
      e.preventDefault();
      pendingRef.current = key;
      timerRef.current = setTimeout(() => {
        pendingRef.current = null;
        timerRef.current = null;
      }, CHORD_TIMEOUT);
      return;
    }
  }, [navigate, showHelp]);

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [handleKeyDown]);

  return { showHelp, setShowHelp, shortcuts };
}

interface ShortcutsHelpProps {
  shortcuts: Shortcut[];
  onClose: () => void;
}

export function ShortcutsHelp({ shortcuts, onClose }: ShortcutsHelpProps) {
  const navShortcuts = shortcuts.filter((s) => s.keys.startsWith("g"));
  const createShortcuts = shortcuts.filter((s) => s.keys.startsWith("n"));

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-lg modal w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-border">
          <h2 className="font-semibold">Keyboard Shortcuts</h2>
          <kbd className="text-xs bg-surface-alt px-2 py-0.5 rounded border border-border">
            ? to toggle
          </kbd>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Global */}
          <div>
            <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Global</h3>
            <div className="space-y-1.5">
              <ShortcutRow keys="Ctrl+K" label="Search" />
              <ShortcutRow keys="Ctrl+J" label="AI Assistant" />
              <ShortcutRow keys="Ctrl+D" label="Debug Console" />
              <ShortcutRow keys="?" label="Show shortcuts" />
            </div>
          </div>

          {/* Navigation */}
          <div>
            <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Navigate</h3>
            <div className="space-y-1.5">
              {navShortcuts.map((s) => (
                <ShortcutRow key={s.keys} keys={s.keys} label={s.label} />
              ))}
            </div>
          </div>

          {/* Create */}
          <div>
            <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Create</h3>
            <div className="space-y-1.5">
              {createShortcuts.map((s) => (
                <ShortcutRow key={s.keys} keys={s.keys} label={s.label} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShortcutRow({ keys, label }: { keys: string; label: string }) {
  const parts = keys.split(/([+ ])/);
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-text-muted">{label}</span>
      <div className="flex items-center gap-0.5">
        {parts.map((part, i) =>
          part === "+" ? (
            <span key={i} className="text-text-muted text-xs mx-0.5">+</span>
          ) : part === " " ? (
            <span key={i} className="text-text-muted text-xs mx-1">then</span>
          ) : (
            <kbd key={i} className="min-w-[1.5rem] text-center text-xs bg-surface-alt px-1.5 py-0.5 rounded border border-border font-mono">
              {part}
            </kbd>
          )
        )}
      </div>
    </div>
  );
}
