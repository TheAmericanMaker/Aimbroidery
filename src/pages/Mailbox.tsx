import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Inbox, Send, FileEdit, Trash2, RefreshCw, Loader2, Mail, Plus,
  Paperclip, Eye, EyeOff, Download, ChevronLeft,
} from "lucide-react";
import {
  fetchFolder, openEmail, deleteEmail, toggleRead, downloadAttachment,
  isImapConfigured,
  type EmailEnvelope, type EmailFull, type AttachmentInfo,
} from "../lib/mailbox";
import { mailboxRepo } from "../lib/repositories";
import type { EmailDraft } from "../lib/repositories/mailboxRepository";
import { ComposeEmail } from "../components/ComposeEmail";
import { useToast } from "../components/Toast";
import { sanitizeEmailHtml } from "../lib/htmlSanitization";

type Folder = "INBOX" | "Sent" | "Drafts" | "Trash";

const FOLDERS: { key: Folder; label: string; icon: typeof Inbox }[] = [
  { key: "INBOX", label: "Inbox", icon: Inbox },
  { key: "Sent", label: "Sent", icon: Send },
  { key: "Drafts", label: "Drafts", icon: FileEdit },
  { key: "Trash", label: "Trash", icon: Trash2 },
];

export function Mailbox() {
  const { addToast } = useToast();
  const showToast = ({ message, type }: { message: string; type: "success" | "error" | "warning" | "info" }) => addToast(type, message);

  const [configured, setConfigured] = useState<boolean | null>(null);
  const [folder, setFolder] = useState<Folder>("INBOX");
  const [emails, setEmails] = useState<EmailEnvelope[]>([]);
  const [drafts, setDrafts] = useState<EmailDraft[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<EmailFull | null>(null);
  const [loadingBody, setLoadingBody] = useState(false);
  const [composing, setComposing] = useState(false);
  const [replyTo, setReplyTo] = useState<{
    uid: number; folder: string; from_address: string; from_name: string; subject: string; body_text: string;
  } | null>(null);
  const [editDraft, setEditDraft] = useState<EmailDraft | null>(null);
  const [page, setPage] = useState(0);

  const PAGE_SIZE = 50;

  // Check config on mount
  useEffect(() => {
    isImapConfigured().then(setConfigured).catch(() => setConfigured(false));
  }, []);

  const loadEmails = useCallback(async () => {
    if (folder === "Drafts") {
      const d = await mailboxRepo.getDrafts();
      setDrafts(d);
      return;
    }
    setLoading(true);
    try {
      const result = await fetchFolder(folder, page, PAGE_SIZE);
      setEmails(result.emails);
      setTotalCount(result.total_count);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to fetch emails";
      showToast({ message: msg, type: "error" });
    } finally {
      setLoading(false);
    }
  }, [folder, page, showToast]);

  useEffect(() => {
    if (configured) {
      setSelectedUid(null);
      setSelectedEmail(null);
      loadEmails();
    }
  }, [configured, loadEmails]);

  async function handleSelectEmail(uid: number) {
    setSelectedUid(uid);
    setLoadingBody(true);
    try {
      const full = await openEmail(folder, uid);
      setSelectedEmail(full);
      // Update read status in the list
      setEmails((prev) =>
        prev.map((e) => (e.uid === uid ? { ...e, is_read: true } : e)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load email";
      showToast({ message: msg, type: "error" });
    } finally {
      setLoadingBody(false);
    }
  }

  async function handleDelete(uid: number) {
    try {
      await deleteEmail(folder, uid);
      setEmails((prev) => prev.filter((e) => e.uid !== uid));
      if (selectedUid === uid) {
        setSelectedUid(null);
        setSelectedEmail(null);
      }
      showToast({ message: "Email deleted", type: "success" });
    } catch {
      showToast({ message: "Failed to delete", type: "error" });
    }
  }

  async function handleToggleRead(uid: number, read: boolean) {
    try {
      await toggleRead(folder, uid, read);
      setEmails((prev) =>
        prev.map((e) => (e.uid === uid ? { ...e, is_read: read } : e)),
      );
    } catch {
      showToast({ message: "Failed to update", type: "error" });
    }
  }

  async function handleDownload(att: AttachmentInfo) {
    if (!selectedEmail) return;
    try {
      await downloadAttachment(folder, selectedEmail.uid, att.part_index, att.filename);
    } catch {
      showToast({ message: "Download failed", type: "error" });
    }
  }

  function handleReply() {
    if (!selectedEmail) return;
    setReplyTo({
      uid: selectedEmail.uid,
      folder: selectedEmail.folder,
      from_address: selectedEmail.from_address,
      from_name: selectedEmail.from_name,
      subject: selectedEmail.subject,
      body_text: selectedEmail.body_text,
    });
    setComposing(true);
  }

  function handleOpenDraft(draft: EmailDraft) {
    setEditDraft(draft);
    setComposing(true);
  }

  async function handleDeleteDraft(id: number) {
    await mailboxRepo.deleteDraft(id);
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  }

  function formatDate(dateStr: string) {
    try {
      const d = new Date(dateStr);
      const now = new Date();
      if (d.toDateString() === now.toDateString()) {
        return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      }
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    } catch {
      return dateStr;
    }
  }

  const unreadCount = emails.filter((e) => !e.is_read).length;

  // Not configured state
  if (configured === false) {
    return (
      <div className="p-6 max-w-md mx-auto text-center space-y-4 mt-20">
        <Mail size={48} className="mx-auto text-text-muted" />
        <h2 className="text-lg font-semibold">Mailbox Not Configured</h2>
        <p className="text-sm text-text-muted">
          Set up your IMAP email server in Settings to view and manage your emails here.
        </p>
        <Link
          to="/settings"
          className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary-hover"
        >
          Go to Settings
        </Link>
      </div>
    );
  }

  if (configured === null) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 size={24} className="animate-spin text-text-muted" />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-4rem)] overflow-hidden">
      {/* Folder sidebar */}
      <div className="w-48 border-r border-border bg-surface-alt p-3 space-y-1 flex-shrink-0">
        {FOLDERS.map((f) => (
          <button
            key={f.key}
            onClick={() => { setFolder(f.key); setPage(0); }}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded text-sm ${
              folder === f.key
                ? "bg-primary/10 text-primary font-medium"
                : "text-text hover:bg-surface"
            }`}
          >
            <f.icon size={16} />
            <span className="flex-1 text-left">{f.label}</span>
            {f.key === "INBOX" && unreadCount > 0 && (
              <span className="bg-primary text-white text-xs rounded-full px-1.5 py-0.5 min-w-[20px] text-center">
                {unreadCount}
              </span>
            )}
          </button>
        ))}

        <hr className="border-border my-3" />

        <button
          onClick={() => { setReplyTo(null); setEditDraft(null); setComposing(true); }}
          className="w-full flex items-center gap-2 px-3 py-2 rounded text-sm bg-primary text-white hover:bg-primary-hover"
        >
          <Plus size={16} />
          Compose
        </button>
      </div>

      {/* Email list */}
      <div className="w-80 border-r border-border flex flex-col flex-shrink-0">
        {/* List header */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <span className="text-sm font-medium">
            {FOLDERS.find((f) => f.key === folder)?.label}
            {folder !== "Drafts" && totalCount > 0 && (
              <span className="text-text-muted ml-1">({totalCount})</span>
            )}
          </span>
          <button
            onClick={loadEmails}
            disabled={loading}
            className="text-text-muted hover:text-text disabled:opacity-50"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          </button>
        </div>

        {/* List content */}
        <div className="flex-1 overflow-y-auto">
          {folder === "Drafts" ? (
            drafts.length === 0 ? (
              <div className="p-6 text-center text-sm text-text-muted">No drafts</div>
            ) : (
              drafts.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center gap-2 px-3 py-2.5 border-b border-border hover:bg-surface-alt cursor-pointer"
                  onClick={() => handleOpenDraft(d)}
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm truncate">{d.to_address || "(no recipient)"}</p>
                    <p className="text-xs text-text-muted truncate">{d.subject || "(no subject)"}</p>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDeleteDraft(d.id); }}
                    className="text-text-muted hover:text-danger"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )
          ) : loading && emails.length === 0 ? (
            <div className="flex items-center justify-center h-32">
              <Loader2 size={20} className="animate-spin text-text-muted" />
            </div>
          ) : emails.length === 0 ? (
            <div className="p-6 text-center text-sm text-text-muted">No emails</div>
          ) : (
            <>
              {emails.map((e) => (
                <div
                  key={e.uid}
                  onClick={() => handleSelectEmail(e.uid)}
                  className={`px-3 py-2.5 border-b border-border cursor-pointer ${
                    selectedUid === e.uid
                      ? "bg-primary/10"
                      : "hover:bg-surface-alt"
                  } ${!e.is_read ? "bg-surface" : ""}`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-sm truncate ${!e.is_read ? "font-semibold" : "text-text-muted"}`}
                    >
                      {e.from_name || e.from_address}
                    </span>
                    <span className="text-xs text-text-muted flex-shrink-0 ml-2">
                      {formatDate(e.date)}
                    </span>
                  </div>
                  <p className={`text-xs truncate mt-0.5 ${!e.is_read ? "font-medium" : "text-text-muted"}`}>
                    {e.subject || "(no subject)"}
                  </p>
                  <div className="flex items-center gap-1 mt-0.5">
                    {e.has_attachments && <Paperclip size={10} className="text-text-muted" />}
                    <span className="text-xs text-text-muted truncate">{e.snippet}</span>
                  </div>
                </div>
              ))}

              {/* Pagination */}
              {totalCount > PAGE_SIZE && (
                <div className="flex items-center justify-center gap-2 py-2">
                  <button
                    disabled={page === 0}
                    onClick={() => setPage((p) => p - 1)}
                    className="text-xs text-primary disabled:text-text-muted"
                  >
                    Previous
                  </button>
                  <span className="text-xs text-text-muted">
                    Page {page + 1}
                  </span>
                  <button
                    disabled={(page + 1) * PAGE_SIZE >= totalCount}
                    onClick={() => setPage((p) => p + 1)}
                    className="text-xs text-primary disabled:text-text-muted"
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Reading pane */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {selectedEmail ? (
          <>
            {/* Email header */}
            <div className="px-4 py-3 border-b border-border space-y-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { setSelectedUid(null); setSelectedEmail(null); }}
                  className="text-text-muted hover:text-text sm:hidden"
                >
                  <ChevronLeft size={18} />
                </button>
                <h2 className="text-sm font-semibold flex-1 truncate">{selectedEmail.subject || "(no subject)"}</h2>
              </div>
              <div className="flex items-center justify-between text-xs text-text-muted">
                <span>
                  From: {selectedEmail.from_name ? `${selectedEmail.from_name} <${selectedEmail.from_address}>` : selectedEmail.from_address}
                </span>
                <span>{formatDate(selectedEmail.date)}</span>
              </div>
              <div className="text-xs text-text-muted">
                To: {selectedEmail.to_address}
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-1">
                <button
                  onClick={handleReply}
                  className="inline-flex items-center gap-1 text-xs border border-border rounded px-2 py-1 hover:bg-surface-alt"
                >
                  <Send size={12} /> Reply
                </button>
                <button
                  onClick={() => handleToggleRead(selectedEmail.uid, !selectedEmail.is_read)}
                  className="inline-flex items-center gap-1 text-xs border border-border rounded px-2 py-1 hover:bg-surface-alt"
                >
                  {selectedEmail.is_read ? <EyeOff size={12} /> : <Eye size={12} />}
                  {selectedEmail.is_read ? "Unread" : "Read"}
                </button>
                <button
                  onClick={() => handleDelete(selectedEmail.uid)}
                  className="inline-flex items-center gap-1 text-xs border border-border rounded px-2 py-1 hover:bg-surface-alt text-danger"
                >
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            </div>

            {/* Attachments bar */}
            {selectedEmail.attachments.length > 0 && (
              <div className="px-4 py-2 border-b border-border bg-surface-alt">
                <span className="text-xs font-medium text-text-muted">
                  {selectedEmail.attachments.length} attachment{selectedEmail.attachments.length > 1 ? "s" : ""}
                </span>
                <div className="flex flex-wrap gap-2 mt-1">
                  {selectedEmail.attachments.map((att, i) => (
                    <button
                      key={i}
                      onClick={() => handleDownload(att)}
                      className="inline-flex items-center gap-1 text-xs border border-border rounded px-2 py-1 bg-surface hover:bg-surface-alt"
                    >
                      <Download size={12} />
                      <span className="truncate max-w-[200px]">{att.filename}</span>
                      <span className="text-text-muted">({formatSize(att.size)})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Email body */}
            <div className="flex-1 overflow-y-auto p-4">
              {selectedEmail.body_html ? (
                <iframe
                  srcDoc={sanitizeEmailHtml(selectedEmail.body_html)}
                  sandbox=""
                  className="w-full border-0 min-h-[400px]"
                  style={{ height: "100%" }}
                  title="Email content"
                />
              ) : (
                <pre className="text-sm whitespace-pre-wrap font-sans">{selectedEmail.body_text}</pre>
              )}
            </div>
          </>
        ) : loadingBody ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 size={24} className="animate-spin text-text-muted" />
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-text-muted">
            <Mail size={48} className="mb-2 opacity-30" />
            <p className="text-sm">Select an email to read</p>
          </div>
        )}
      </div>

      {/* Compose modal */}
      {composing && (
        <ComposeEmail
          onClose={() => { setComposing(false); setReplyTo(null); setEditDraft(null); }}
          onSent={loadEmails}
          replyTo={replyTo || undefined}
          draftId={editDraft?.id}
          initialTo={editDraft?.to_address}
          initialSubject={editDraft?.subject}
          initialBody={editDraft?.body}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
