/**
 * UpdateChecker — Checks for app updates using Tauri's updater plugin.
 *
 * Behavior:
 * - Configurable: can be disabled in Settings (key: "auto_update_check")
 * - Throttled: only checks once per 24 hours (key: "last_update_check")
 * - Error/up-to-date states auto-dismiss after 4 seconds
 * - "Available" and "Ready" states persist until user acts or dismisses
 * - Runs 3 seconds after mount to avoid blocking startup
 *
 * Requires:
 *   - tauri-plugin-updater configured in Cargo.toml + tauri.conf.json
 *   - "updater:default" and "process:allow-restart" in capabilities
 *   - Valid pubkey in tauri.conf.json plugins.updater
 */

import { useEffect, useState, useRef } from "react";
import { Download, RefreshCw, CheckCircle, XCircle, X } from "lucide-react";
import { settingsRepo } from "../lib/repositories";

// Dynamic imports for Tauri plugins — fail gracefully in dev/browser mode
let checkUpdate: (() => Promise<any>) | null = null;
let relaunch: (() => Promise<void>) | null = null;

const pluginPromise = Promise.all([
  import("@tauri-apps/plugin-updater").then((m) => { checkUpdate = m.check; }).catch(() => {}),
  import("@tauri-apps/plugin-process").then((m) => { relaunch = m.relaunch; }).catch(() => {}),
]);

/** Minimum hours between automatic checks */
const CHECK_INTERVAL_HOURS = 24;

type UpdateState = "idle" | "checking" | "available" | "downloading" | "ready" | "error" | "up-to-date";

export function UpdateChecker() {
  const [state, setState] = useState<UpdateState>("idle");
  const [version, setVersion] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [update, setUpdate] = useState<any>(null);
  const autoDismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const timer = setTimeout(async () => {
      await pluginPromise;
      if (!checkUpdate) return; // Browser mode or plugin missing

      // Check if auto-update is disabled in settings
      try {
        const enabled = await settingsRepo.get("auto_update_check");
        if (enabled === "false") return;
      } catch { /* settings not available yet, proceed */ }

      // Throttle: skip if checked within the last CHECK_INTERVAL_HOURS
      try {
        const lastCheck = await settingsRepo.get("last_update_check");
        if (lastCheck) {
          const elapsed = Date.now() - Number(lastCheck);
          if (elapsed < CHECK_INTERVAL_HOURS * 60 * 60 * 1000) return;
        }
      } catch { /* proceed if we can't read */ }

      setState("checking");
      try {
        // Record that we checked (even if it fails, so we don't spam retries)
        await settingsRepo.set("last_update_check", String(Date.now())).catch(() => {});

        const result = await checkUpdate();
        if (result) {
          setVersion(result.version);
          setUpdate(result);
          setState("available");
          setVisible(true);
        } else {
          setState("up-to-date");
          // Briefly show "up to date", then auto-dismiss
          setVisible(true);
          autoDismissTimer.current = setTimeout(() => setVisible(false), 4000);
        }
      } catch (err: any) {
        console.warn("[UpdateChecker] Check failed:", err?.message || err);
        setState("error");
        setError(err?.message || "Update check failed");
        // Briefly show error, then auto-dismiss
        setVisible(true);
        autoDismissTimer.current = setTimeout(() => setVisible(false), 4000);
      }
    }, 3000);

    return () => {
      clearTimeout(timer);
      clearTimeout(autoDismissTimer.current);
    };
  }, []);

  async function handleDownloadAndInstall() {
    if (!update) return;
    clearTimeout(autoDismissTimer.current);
    setState("downloading");
    setProgress(0);

    try {
      await update.downloadAndInstall((event: any) => {
        if (event.event === "Started" && event.data?.contentLength) {
          setProgress(0);
        } else if (event.event === "Progress") {
          setProgress((prev) => prev + (event.data?.chunkLength || 0));
        } else if (event.event === "Finished") {
          setProgress(100);
        }
      });
      setState("ready");
    } catch (err: any) {
      setState("error");
      setError(err?.message || "Download failed");
      autoDismissTimer.current = setTimeout(() => setVisible(false), 4000);
    }
  }

  async function handleRestart() {
    if (relaunch) {
      await relaunch();
    }
  }

  function dismiss() {
    clearTimeout(autoDismissTimer.current);
    setDismissed(true);
    setVisible(false);
  }

  // Nothing to show
  if (state === "idle" || state === "checking" || dismissed || !visible) {
    return null;
  }

  return (
    <div
      className={`fixed bottom-4 right-4 z-50 max-w-sm transition-all duration-300
                  ${visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2 pointer-events-none"}`}
    >
      <div className="bg-surface border border-border rounded-lg shadow-lg p-4">
        <div className="flex items-start gap-3">
          {/* Icon */}
          <div className="mt-0.5">
            {state === "available" && <Download size={18} className="text-primary" />}
            {state === "downloading" && <RefreshCw size={18} className="text-primary animate-spin" />}
            {state === "ready" && <CheckCircle size={18} className="text-success" />}
            {state === "error" && <XCircle size={18} className="text-danger" />}
            {state === "up-to-date" && <CheckCircle size={18} className="text-success" />}
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            {state === "available" && (
              <>
                <p className="text-sm font-medium">Update Available</p>
                <p className="text-xs text-text-muted mt-0.5">
                  Version {version} is ready to download.
                </p>
                <button
                  onClick={handleDownloadAndInstall}
                  className="mt-2 px-3 py-1.5 bg-primary text-white text-xs font-medium rounded cursor-pointer hover:bg-primary/90 transition-colors"
                >
                  Download & Install
                </button>
              </>
            )}

            {state === "downloading" && (
              <>
                <p className="text-sm font-medium">Downloading Update...</p>
                <div className="mt-2 w-full bg-border rounded-full h-1.5">
                  <div
                    className="bg-primary h-1.5 rounded-full transition-all"
                    style={{ width: `${Math.min(progress > 0 ? Math.max(progress / 10000, 5) : 2, 100)}%` }}
                  />
                </div>
              </>
            )}

            {state === "ready" && (
              <>
                <p className="text-sm font-medium">Update Ready</p>
                <p className="text-xs text-text-muted mt-0.5">
                  Restart to apply version {version}.
                </p>
                <button
                  onClick={handleRestart}
                  className="mt-2 px-3 py-1.5 bg-success text-success-foreground text-xs font-medium rounded cursor-pointer hover:bg-success/90 transition-colors"
                >
                  Restart Now
                </button>
              </>
            )}

            {state === "up-to-date" && (
              <p className="text-sm font-medium text-success">Up to date</p>
            )}

            {state === "error" && (
              <>
                <p className="text-sm font-medium">Update Failed</p>
                <p className="text-xs text-text-muted mt-0.5">{error}</p>
              </>
            )}
          </div>

          {/* Dismiss */}
          <button
            onClick={dismiss}
            className="text-text-muted hover:text-text cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
