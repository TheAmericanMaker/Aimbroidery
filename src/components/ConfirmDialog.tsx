import { useState, useCallback, useRef, useEffect, createContext, useContext } from "react";
import { AlertTriangle, Type } from "lucide-react";

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "default";
}

interface PromptOptions {
  title: string;
  message: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
}

const ConfirmContext = createContext<ConfirmContextValue>({
  confirm: () => Promise.resolve(false),
  prompt: () => Promise.resolve(null),
});

export function useConfirm() {
  return useContext(ConfirmContext).confirm;
}

export function usePromptDialog() {
  return useContext(ConfirmContext).prompt;
}

const VARIANT_STYLES = {
  danger: "bg-danger text-danger-foreground hover:bg-red-700",
  warning: "bg-warning text-warning-foreground hover:brightness-110",
  default: "bg-primary text-white hover:bg-primary-hover",
};

type DialogState =
  | { mode: "confirm"; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { mode: "prompt"; options: PromptOptions; resolve: (value: string | null) => void };

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DialogState | null>(null);
  const [promptValue, setPromptValue] = useState("");

  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setState({ mode: "confirm", options, resolve });
    });
  }, []);

  const prompt = useCallback((options: PromptOptions): Promise<string | null> => {
    return new Promise<string | null>((resolve) => {
      setPromptValue(options.defaultValue || "");
      setState({ mode: "prompt", options, resolve });
    });
  }, []);

  function handleConfirm() {
    if (!state) return;
    if (state.mode === "confirm") {
      state.resolve(true);
    } else {
      state.resolve(promptValue);
    }
    setState(null);
    setPromptValue("");
  }

  function handleCancel() {
    if (!state) return;
    if (state.mode === "confirm") {
      state.resolve(false);
    } else {
      state.resolve(null);
    }
    setState(null);
    setPromptValue("");
  }

  // Auto-focus and trap keyboard
  useEffect(() => {
    if (!state) return;
    // For prompt mode, focus the input; for confirm mode, focus cancel
    if (state.mode === "prompt") {
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      cancelRef.current?.focus();
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        handleCancel();
      }
      if (e.key === "Enter" && state?.mode === "prompt") {
        e.preventDefault();
        handleConfirm();
      }
      // Simple focus trap
      if (e.key === "Tab") {
        const focusable = overlayRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled])'
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [state, promptValue]);

  const variant = state?.mode === "confirm" ? (state.options.variant || "danger") : "default";
  const IconComponent = state?.mode === "prompt" ? Type : AlertTriangle;

  return (
    <ConfirmContext.Provider value={{ confirm, prompt }}>
      {children}
      {state && (
        <div
          ref={overlayRef}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) handleCancel(); }}
          role="dialog"
          aria-modal="true"
          aria-label={state.options.title}
        >
          <div className="bg-surface border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4 animate-in">
            <div className="flex items-start gap-3 mb-4">
              <div className={`p-2 rounded-lg flex-shrink-0 ${
                variant === "danger" ? "bg-danger-light" :
                variant === "warning" ? "bg-warning-light" : "bg-info-light"
              }`}>
                <IconComponent size={20} className={
                  variant === "danger" ? "text-danger" :
                  variant === "warning" ? "text-warning" : "text-primary"
                } />
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-text">{state.options.title}</h3>
                <p className="text-sm text-text-muted mt-1">{state.options.message}</p>
              </div>
            </div>
            {state.mode === "prompt" && (
              <input
                ref={inputRef}
                type="text"
                value={promptValue}
                onChange={(e) => setPromptValue(e.target.value)}
                placeholder={state.options.placeholder || ""}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm mb-4 outline-none focus:border-primary bg-surface text-text"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                ref={cancelRef}
                onClick={handleCancel}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-border text-text hover:bg-surface-alt transition-colors cursor-pointer"
              >
                {state.options.cancelLabel || "Cancel"}
              </button>
              <button
                onClick={handleConfirm}
                className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${VARIANT_STYLES[variant]}`}
              >
                {state.options.confirmLabel || (state.mode === "prompt" ? "OK" : "Confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
