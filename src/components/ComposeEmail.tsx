import { useState } from "react";
import { X, Send, Save, Paperclip, Loader2, Trash2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
import { sendWithAttachments } from "../lib/mailbox";
import { mailboxRepo } from "../lib/repositories";
import { useToast } from "./Toast";

interface Attachment {
  filename: string;
  mime_type: string;
  data: string; // base64
  size: number;
}

interface ComposeEmailProps {
  onClose: () => void;
  onSent?: () => void;
  /** Pre-fill for reply */
  replyTo?: {
    uid: number;
    folder: string;
    from_address: string;
    from_name: string;
    subject: string;
    body_text: string;
  };
  /** Resume from draft */
  draftId?: number;
  initialTo?: string;
  initialSubject?: string;
  initialBody?: string;
}

export function ComposeEmail({
  onClose,
  onSent,
  replyTo,
  draftId,
  initialTo,
  initialSubject,
  initialBody,
}: ComposeEmailProps) {
  const { addToast } = useToast();
  const showToast = ({ message, type }: { message: string; type: "success" | "error" | "warning" | "info" }) => addToast(type, message);

  const [to, setTo] = useState(
    initialTo || (replyTo ? replyTo.from_address : ""),
  );
  const [subject, setSubject] = useState(
    initialSubject ||
      (replyTo
        ? replyTo.subject.startsWith("Re:")
          ? replyTo.subject
          : `Re: ${replyTo.subject}`
        : ""),
  );
  const [body, setBody] = useState(
    initialBody ||
      (replyTo
        ? `\n\n--- Original Message ---\nFrom: ${replyTo.from_name || replyTo.from_address}\n\n${replyTo.body_text}`
        : ""),
  );
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  async function handleAttach() {
    const selected = await open({
      multiple: true,
      title: "Attach Files",
    });
    if (!selected) return;

    const paths = Array.isArray(selected) ? selected : [selected];
    for (const filePath of paths) {
      try {
        const bytes = await readFile(filePath);
        const b64 = btoa(
          Array.from(new Uint8Array(bytes))
            .map((b) => String.fromCharCode(b))
            .join(""),
        );
        const filename = filePath.split(/[/\\]/).pop() || "file";
        const ext = filename.split(".").pop()?.toLowerCase() || "";
        const mimeMap: Record<string, string> = {
          pdf: "application/pdf",
          png: "image/png",
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          gif: "image/gif",
          svg: "image/svg+xml",
          zip: "application/zip",
          csv: "text/csv",
          doc: "application/msword",
          docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          xls: "application/vnd.ms-excel",
          xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          dst: "application/octet-stream",
          pes: "application/octet-stream",
          jef: "application/octet-stream",
        };
        setAttachments((prev) => [
          ...prev,
          {
            filename,
            mime_type: mimeMap[ext] || "application/octet-stream",
            data: b64,
            size: bytes.length,
          },
        ]);
      } catch {
        showToast({ message: `Failed to read file`, type: "error" });
      }
    }
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSend() {
    if (!to.trim()) {
      showToast({ message: "Recipient email is required", type: "error" });
      return;
    }
    setSending(true);
    try {
      const result = await sendWithAttachments({
        to: to.trim(),
        subject,
        body,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          mime_type: a.mime_type,
          data: a.data,
        })),
      });
      if (result.success) {
        if (draftId) await mailboxRepo.deleteDraft(draftId);
        showToast({ message: "Email sent!", type: "success" });
        onSent?.();
        onClose();
      } else {
        showToast({ message: result.message, type: "error" });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Send failed";
      showToast({ message: msg, type: "error" });
    } finally {
      setSending(false);
    }
  }

  async function handleSaveDraft() {
    setSavingDraft(true);
    try {
      await mailboxRepo.saveDraft(
        {
          to_address: to,
          to_name: "",
          subject,
          body,
          reply_to_uid: replyTo?.uid ?? null,
          reply_to_folder: replyTo?.folder ?? null,
          attachments_json: JSON.stringify(
            attachments.map((a) => ({ filename: a.filename, mime_type: a.mime_type, size: a.size })),
          ),
        },
        draftId,
      );
      showToast({ message: "Draft saved", type: "success" });
      onClose();
    } catch {
      showToast({ message: "Failed to save draft", type: "error" });
    } finally {
      setSavingDraft(false);
    }
  }

  function formatSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-surface border border-border rounded-lg shadow-lg w-full max-w-2xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold">
            {replyTo ? "Reply" : "New Email"}
          </h2>
          <button onClick={onClose} className="text-text-muted hover:text-text">
            <X size={18} />
          </button>
        </div>

        {/* Form */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">To</label>
            <input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">Message</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={12}
              className="w-full border border-border rounded px-3 py-2 text-sm bg-surface resize-y"
            />
          </div>

          {/* Attachments */}
          {attachments.length > 0 && (
            <div className="space-y-1">
              <span className="text-xs font-medium text-text-muted">Attachments</span>
              {attachments.map((a, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between border border-border rounded px-3 py-1.5 text-xs"
                >
                  <span className="truncate">
                    {a.filename} ({formatSize(a.size)})
                  </span>
                  <button onClick={() => removeAttachment(i)} className="text-text-muted hover:text-danger ml-2">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border">
          <button
            onClick={handleAttach}
            className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text"
          >
            <Paperclip size={14} />
            Attach
          </button>
          <div className="flex gap-2">
            <button
              onClick={handleSaveDraft}
              disabled={savingDraft}
              className="inline-flex items-center gap-1.5 border border-border px-3 py-1.5 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
            >
              <Save size={14} />
              {savingDraft ? "Saving..." : "Save Draft"}
            </button>
            <button
              onClick={handleSend}
              disabled={sending}
              className="inline-flex items-center gap-1.5 bg-primary text-white px-4 py-1.5 rounded text-sm hover:bg-primary-hover disabled:opacity-50"
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
