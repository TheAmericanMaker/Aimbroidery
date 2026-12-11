import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";

interface StatusConfirmProps {
  /** The status label to display in the confirmation prompt */
  newStatus: string;
  /** CSS classes for the status badge preview */
  badgeClass?: string;
  /** Called when the user confirms the status change */
  onConfirm: () => void;
  /** Called when the user cancels */
  onCancel: () => void;
}

/**
 * Lightweight inline confirmation popover for status changes.
 * Renders as a small bar with "Change to {status}?" and confirm/cancel buttons.
 * Auto-focuses the confirm button and dismisses on Escape.
 */
export function StatusConfirm({ newStatus, badgeClass, onConfirm, onCancel }: StatusConfirmProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onCancel();
      }
    }
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [onCancel]);

  return (
    <div
      ref={containerRef}
      className="inline-flex items-center gap-2 bg-surface border border-primary/30 rounded-lg px-3 py-1.5 shadow-md animate-fade-in"
    >
      <span className="text-xs text-text-muted">Change to</span>
      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${badgeClass || ""}`}>
        {newStatus.replace(/_/g, " ")}
      </span>
      <span className="text-xs text-text-muted">?</span>
      <button
        ref={confirmRef}
        onClick={onConfirm}
        className="p-1 rounded-md bg-success/10 text-success hover:bg-success/20 transition-colors cursor-pointer"
        title="Confirm"
      >
        <Check size={14} />
      </button>
      <button
        onClick={onCancel}
        className="p-1 rounded-md bg-danger/10 text-danger hover:bg-danger/20 transition-colors cursor-pointer"
        title="Cancel"
      >
        <X size={14} />
      </button>
    </div>
  );
}

/**
 * Hook that manages the pending status confirmation state.
 * Returns the pending status (or null), a request function, confirm, and cancel.
 */
export function useStatusConfirm(
  onStatusChange: (newStatus: string) => Promise<void>
) {
  const [pending, setPending] = useState<string | null>(null);

  function requestChange(newStatus: string) {
    setPending(newStatus);
  }

  async function confirm() {
    if (pending) {
      await onStatusChange(pending);
      setPending(null);
    }
  }

  function cancel() {
    setPending(null);
  }

  return { pending, requestChange, confirm, cancel };
}
