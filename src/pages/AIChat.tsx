import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../lib/store";

/**
 * The full-page AI chat route now redirects to the dashboard
 * and opens the persistent drawer instead.
 */
export function AIAssistant() {
  const navigate = useNavigate();
  const openAiChat = useAppStore((s) => s.openAiChat);

  useEffect(() => {
    openAiChat();
    navigate("/", { replace: true });
  }, []);

  return null;
}
