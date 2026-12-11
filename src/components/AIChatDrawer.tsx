import { useAppStore } from "../lib/store";
import { AIChat } from "./AIChat";

export function AIChatDrawer() {
  const open = useAppStore((s) => s.aiChatOpen);
  const { entityType, entityId } = useAppStore((s) => s.aiChatContext);
  const closeAiChat = useAppStore((s) => s.closeAiChat);

  return (
    <div
      className={`fixed top-0 right-0 bottom-0 w-96 z-40 transform transition-transform duration-200 ease-in-out shadow-xl print:hidden ${
        open ? "translate-x-0" : "translate-x-full pointer-events-none"
      }`}
      role="complementary"
      aria-label="AI Assistant"
    >
      <AIChat
        entityType={entityType}
        entityId={entityId}
        onClose={closeAiChat}
      />
    </div>
  );
}
