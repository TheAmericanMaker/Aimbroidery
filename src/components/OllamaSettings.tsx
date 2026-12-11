import { useEffect, useRef, useState } from "react";
import { Download, Trash2, Check, Loader2, ExternalLink, RefreshCw, X, CircleDot, Cloud } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  checkOllamaServer,
  listOllamaModels,
  pullOllamaModel,
  deleteOllamaModel,
  checkModelToolSupport,
  type OllamaModelInfo,
  type PullProgress,
} from "../lib/ai/ollamaManagement";

interface Props {
  endpoint: string;
  model: string;
  apiKey: string;
  onEndpointChange: (v: string) => void;
  onModelChange: (v: string) => void;
  onApiKeyChange: (v: string) => void;
}

const RECOMMENDED_MODELS = [
  { name: "llama3.2", desc: "Fast and capable, recommended for most users", cloud: false },
  { name: "mistral", desc: "Very capable, good tool support", cloud: false },
  { name: "llama3.2:1b", desc: "Ultra-fast, good for simple questions", cloud: false },
  { name: "phi3:mini", desc: "Small and efficient", cloud: false },
  { name: "qwen3.5:cloud", desc: "Cloud model, powerful reasoning", cloud: true },
  { name: "devstral-2:123b-cloud", desc: "Cloud model, large coding/reasoning", cloud: true },
];

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

export function OllamaSettings({ endpoint, model, apiKey, onEndpointChange, onModelChange }: Props) {
  const [serverStatus, setServerStatus] = useState<"checking" | "online" | "offline">("checking");
  const [serverVersion, setServerVersion] = useState<string>("");
  const [models, setModels] = useState<OllamaModelInfo[]>([]);
  const [pulling, setPulling] = useState<{ modelName: string; percent: number; status: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState("");
  const [toolSupport, setToolSupport] = useState<Record<string, boolean>>({});
  const [checkingTools, setCheckingTools] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const throttleRef = useRef<number>(0);

  useEffect(() => {
    const timer = setTimeout(() => checkServer(), 300);
    return () => clearTimeout(timer);
  }, [endpoint]);

  useEffect(() => {
    if (endpoint.includes("ollama.com")) {
      onEndpointChange("http://localhost:11434");
    }
  }, []);

  async function checkServer() {
    setServerStatus("checking");
    setError(null);
    const result = await checkOllamaServer(endpoint, apiKey || undefined);
    if (result.running) {
      setServerStatus("online");
      setServerVersion(result.version ?? "");
      await loadModels();
    } else {
      setServerStatus("offline");
      setServerVersion("");
      setModels([]);
    }
  }

  async function loadModels() {
    try {
      const list = await listOllamaModels(endpoint, apiKey || undefined);
      setModels(list);
      checkToolSupportForModels(list);
    } catch (err: any) {
      setError(err?.message || "Failed to load models");
    }
  }

  async function checkToolSupportForModels(modelList: OllamaModelInfo[]) {
    if (modelList.length === 0) return;
    setCheckingTools(true);
    const results: Record<string, boolean> = {};
    for (const m of modelList) {
      results[m.name] = await checkModelToolSupport(endpoint, m.name, apiKey || undefined);
    }
    setToolSupport(results);
    setCheckingTools(false);
  }

  async function handlePull(modelName: string) {
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setPulling({ modelName, percent: 0, status: "Starting download..." });

    try {
      await pullOllamaModel(
        endpoint,
        modelName,
        (progress: PullProgress) => {
          const now = Date.now();
          if (now - throttleRef.current < 250 && progress.status !== "success") return;
          throttleRef.current = now;
          setPulling({ modelName, percent: progress.percent, status: progress.status });
        },
        controller.signal,
        apiKey || undefined,
      );
      setPulling(null);
      abortRef.current = null;
      await loadModels();
      if (!model) onModelChange(modelName);
    } catch (err: any) {
      setPulling(null);
      abortRef.current = null;
      if (err?.name !== "AbortError") {
        setError(err?.message || "Download failed");
      }
    }
  }

  function handleCancelPull() {
    abortRef.current?.abort();
    setPulling(null);
    abortRef.current = null;
  }

  async function handleDelete(modelName: string) {
    setError(null);
    try {
      await deleteOllamaModel(endpoint, modelName, apiKey || undefined);
      setDeleteConfirm(null);
      if (model === modelName) onModelChange("");
      await loadModels();
    } catch (err: any) {
      setError(err?.message || "Failed to delete model");
    }
  }

  const installedNames = new Set(models.map((m) => m.name));

  return (
    <div className="space-y-4">
      {/* Server Status */}
      <div className={`rounded-lg border px-4 py-3 ${
        serverStatus === "online"
          ? "border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20"
          : serverStatus === "offline"
          ? "border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20"
          : "border-border bg-surface"
      }`}>
        <div className="flex items-center gap-2">
          {serverStatus === "checking" && (
            <Loader2 size={14} className="animate-spin text-text-muted" />
          )}
          {serverStatus === "online" && (
            <div className="w-2.5 h-2.5 rounded-full bg-green-500" />
          )}
          {serverStatus === "offline" && (
            <div className="w-2.5 h-2.5 rounded-full bg-red-500" />
          )}
          <span className="text-sm font-medium">
            {serverStatus === "checking" && "Checking Ollama server..."}
            {serverStatus === "online" && `Ollama is running${serverVersion ? ` (v${serverVersion})` : ""}`}
            {serverStatus === "offline" && "Ollama is not running"}
          </span>
          {serverStatus !== "checking" && (
            <button
              onClick={checkServer}
              className="ml-auto text-xs text-text-muted hover:text-text cursor-pointer flex items-center gap-1"
            >
              <RefreshCw size={12} />
              Retry
            </button>
          )}
        </div>

        {serverStatus === "offline" && (
          <div className="mt-3 text-sm text-text-muted space-y-2">
            <p>Ollama runs AI models locally on your computer. To get started:</p>
            <ol className="list-decimal list-inside space-y-1 text-xs">
              <li>Download and install Ollama</li>
              <li>Run it &mdash; it starts automatically in the background</li>
              <li>Come back here and click Retry</li>
            </ol>
            <button
              onClick={() => openUrl("https://ollama.com/download")}
              className="inline-flex items-center gap-1.5 mt-1 text-xs text-primary hover:text-primary-hover cursor-pointer font-medium"
            >
              <ExternalLink size={12} />
              Download Ollama
            </button>
          </div>
        )}
      </div>

      {/* Endpoint URL */}
      <div>
        <label className="block text-xs font-medium mb-1">Endpoint URL</label>
        <input
          type="text"
          value={endpoint}
          onChange={(e) => onEndpointChange(e.target.value)}
          placeholder="http://localhost:11434"
          className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
        />
      </div>

      {/* Installed Models (unified — local + cloud) */}
      {serverStatus === "online" && (
        <div>
          <label className="block text-xs font-medium mb-2">Installed Models</label>
          {models.length === 0 ? (
            <p className="text-xs text-text-muted border border-border rounded-lg px-4 py-3">
              No models installed yet. Download one below to get started.
            </p>
          ) : (
            <div className="space-y-1.5">
              {models.map((m) => {
                const isSelected = model === m.name;
                const isCloud = m.name.endsWith("-cloud");
                const isDeleting = deleteConfirm === m.name;
                return (
                  <div
                    key={m.name}
                    className={`flex items-center gap-3 border rounded-lg px-3 py-2.5 cursor-pointer transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-surface-alt"
                    }`}
                    onClick={() => !isDeleting && onModelChange(m.name)}
                  >
                    <CircleDot
                      size={16}
                      className={isSelected ? "text-primary" : "text-text-muted opacity-30"}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium truncate">{m.name}</span>
                        {isCloud && (
                          <span className="text-[10px] bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 px-1.5 py-0.5 rounded font-medium shrink-0">
                            Cloud
                          </span>
                        )}
                        {m.name in toolSupport && (
                          toolSupport[m.name] ? (
                            <span className="text-[10px] bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 px-1.5 py-0.5 rounded font-medium shrink-0">
                              Tools
                            </span>
                          ) : (
                            <span className="text-[10px] bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-1.5 py-0.5 rounded font-medium shrink-0">
                              No tools
                            </span>
                          )
                        )}
                        {checkingTools && !(m.name in toolSupport) && (
                          <Loader2 size={10} className="animate-spin text-text-muted shrink-0" />
                        )}
                      </div>
                      <div className="text-xs text-text-muted">
                        {m.parameter_size && <span>{m.parameter_size}</span>}
                        {m.parameter_size && m.size > 0 && <span> &middot; </span>}
                        {m.size > 0 && !isCloud && <span>{formatBytes(m.size)}</span>}
                        {m.family && <span>{(m.parameter_size || m.size > 0) ? " \u00b7 " : ""}{m.family}</span>}
                      </div>
                    </div>
                    {isDeleting ? (
                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <span className="text-xs text-text-muted">Delete?</span>
                        <button
                          onClick={() => handleDelete(m.name)}
                          className="text-xs text-danger hover:text-red-700 font-medium cursor-pointer"
                        >
                          Yes
                        </button>
                        <button
                          onClick={() => setDeleteConfirm(null)}
                          className="text-xs text-text-muted hover:text-text cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : !isCloud ? (
                      <button
                        onClick={(e) => { e.stopPropagation(); setDeleteConfirm(m.name); }}
                        className="text-text-muted hover:text-danger cursor-pointer p-1"
                        title="Delete model"
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          {model && model in toolSupport && !toolSupport[model] && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
              This model does not support tool calling. The AI assistant won't be able to look up real shop data
              (customers, orders, inventory). For full functionality, choose a model marked "Tools" above.
            </p>
          )}
        </div>
      )}

      {/* Download Progress */}
      {pulling && (
        <div className="border border-border rounded-lg px-4 py-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Downloading {pulling.modelName}...</span>
            <button
              onClick={handleCancelPull}
              className="text-xs text-text-muted hover:text-danger cursor-pointer flex items-center gap-1"
            >
              <X size={12} />
              Cancel
            </button>
          </div>
          <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
            <div
              className="bg-primary h-2 rounded-full transition-all duration-300"
              style={{ width: `${pulling.percent}%` }}
            />
          </div>
          <p className="text-xs text-text-muted">{pulling.status}{pulling.percent > 0 ? ` (${pulling.percent}%)` : ""}</p>
        </div>
      )}

      {/* Download / Use Model */}
      {serverStatus === "online" && !pulling && (
        <div>
          <label className="block text-xs font-medium mb-2">Download / Use Model</label>

          {/* Recommended models */}
          <div className="space-y-1.5">
            {RECOMMENDED_MODELS.map((rec) => {
              const installed = installedNames.has(rec.name);
              return (
                <div
                  key={rec.name}
                  className="flex items-center gap-3 border border-border rounded-lg px-3 py-2.5"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium">{rec.name}</span>
                      {rec.cloud && (
                        <span className="text-[10px] bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 px-1.5 py-0.5 rounded font-medium shrink-0">
                          Cloud
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-text-muted">{rec.desc}</div>
                  </div>
                  {installed ? (
                    <span className="flex items-center gap-1 text-xs text-success">
                      <Check size={14} />
                      Installed
                    </span>
                  ) : (
                    <button
                      onClick={() => handlePull(rec.name)}
                      className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer font-medium"
                    >
                      <Download size={14} />
                      {rec.cloud ? "Use" : "Download"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Custom model input */}
          <div className="flex items-center gap-2 mt-3">
            <input
              type="text"
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="Model name (e.g. gemma3:4b or qwen3.5:cloud)"
              className="flex-1 border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <button
              onClick={() => { if (customModel.trim()) handlePull(customModel.trim()); }}
              disabled={!customModel.trim()}
              className="flex items-center gap-1 border border-border px-3 py-2 rounded-lg text-sm hover:bg-surface-alt cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              Download
            </button>
          </div>

          {/* Cloud models link */}
          <div className="flex items-start gap-2.5 mt-3 border border-border rounded-lg px-4 py-3">
            <Cloud size={16} className="text-blue-500 mt-0.5 shrink-0" />
            <div className="space-y-1.5">
              <p className="text-sm">
                <button
                  onClick={() => openUrl("https://ollama.com/search?c=cloud")}
                  className="text-primary hover:text-primary-hover cursor-pointer font-medium inline-flex items-center gap-1"
                >
                  Browse cloud models
                  <ExternalLink size={12} />
                </button>
              </p>
              <p className="text-xs text-text-muted">
                Cloud models run on Ollama's servers but are accessed through your local Ollama installation.
                To use them, run <code className="bg-surface-alt px-1.5 py-0.5 rounded text-text font-mono">ollama signin</code> in a terminal first.
                Then download any cloud model by name (e.g. <code className="bg-surface-alt px-1 py-0.5 rounded text-text font-mono">qwen3.5:cloud</code>).
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Error display */}
      {error && (
        <div className="text-xs text-danger bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {/* Help text */}
      <p className="text-xs text-text-muted">
        Local models run privately on your computer. Cloud models (ending in <code className="bg-surface-alt px-1 py-0.5 rounded font-mono">-cloud</code>) run on Ollama's servers &mdash;
        your conversations are sent to their servers. Both are accessed through the same local Ollama installation.
      </p>
    </div>
  );
}
