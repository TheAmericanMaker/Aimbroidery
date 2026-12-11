import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/lora";
import "@fontsource/jetbrains-mono";
import App from "./App";
import { installOllamaFetchPatch } from "./lib/ai/ollamaFetchPatch";

// Patch browser fetch to proxy Ollama requests through Rust (bypasses CORS in production builds)
installOllamaFetchPatch();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
