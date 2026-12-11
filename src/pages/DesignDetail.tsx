import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit, Upload, Plus, CheckCircle, Trash2, Send, ClipboardCheck, Save, Bot } from "lucide-react";
import { designRepo, settingsRepo } from "../lib/repositories";
import { designStatusColors as statusColors, approvalStatusColors as approvalColors } from "../lib/statusColors";
import { ThreadColorEditor } from "../components/ThreadColorEditor";
import { ImageUploader } from "../components/ImageUploader";
import { StatusConfirm } from "../components/StatusConfirm";
import { StatusHistory } from "../components/StatusHistory";
import { logStatusChange } from "../lib/statusLog";
import { useAppStore } from "../lib/store";
import { sendProofEmail } from "../lib/email";
import { useToast } from "../components/Toast";
import { useConfirm, usePromptDialog } from "../components/ConfirmDialog";
import { debugLog } from "../lib/debugLogger";
import { mkdir, writeFile, readFile, BaseDirectory, exists } from "@tauri-apps/plugin-fs";
import { generateStitchPreview, supportsPreview, extractMetadata } from "../lib/stitchPreview";

import { estimateConsumption, metersPerColor } from "../lib/threadConsumption";

interface Design {
  id: number;
  name: string;
  customer_id: number | null;
  customer_name: string | null;
  customer_email: string | null;
  description: string | null;
  placement: string | null;
  width_inches: number | null;
  height_inches: number | null;
  stitch_count: number | null;
  status: string;
  notes: string | null;
}

interface Version {
  id: number;
  version_number: number;
  label: string | null;
  is_production_ready: number;
  change_notes: string | null;
  created_at: string;
}

interface DesignFile {
  id: number;
  design_version_id: number;
  file_name: string;
  file_path: string;
  file_format: string;
  file_hash: string | null;
  variant_label: string | null;
  notes: string | null;
}

interface ThreadProfile {
  id: number;
  design_version_id: number;
  name: string;
  variant_label: string | null;
  colors: ThreadColor[];
}

interface ThreadColor {
  id: number;
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  hex_color: string | null;
  notes: string | null;
  pantone_code: string | null;
}

interface Approval {
  id: number;
  design_version_id: number;
  version_number: number;
  status: string;
  sent_date: string | null;
  response_date: string | null;
  customer_feedback: string | null;
  created_at: string;
}

interface SewOut {
  id: number;
  design_version_id: number;
  version_number: number;
  garment_description: string | null;
  result: string;
  notes: string | null;
  profile_name: string | null;
  file_name: string | null;
  created_at: string;
}


export function DesignDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const confirm = useConfirm();
  const promptDialog = usePromptDialog();
  const currentUser = useAppStore((s) => s.currentUser);
  const [design, setDesign] = useState<Design | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [files, setFiles] = useState<Record<number, DesignFile[]>>({});
  const [profiles, setProfiles] = useState<Record<number, ThreadProfile[]>>({});
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [sewOuts, setSewOuts] = useState<SewOut[]>([]);
  const [machineNeedles, setMachineNeedles] = useState(15);

  // Form toggles
  const [addingProfileToVersion, setAddingProfileToVersion] = useState<number | null>(null);
  const [newProfileName, setNewProfileName] = useState("");
  const [showApprovalForm, setShowApprovalForm] = useState(false);
  const [showSewOutForm, setShowSewOutForm] = useState(false);
  const [filePreviews, setFilePreviews] = useState<Record<number, string>>({});

  // Approval form
  const [approvalForm, setApprovalForm] = useState({
    design_version_id: 0,
    status: "pending_review",
    sent_date: new Date().toISOString().split("T")[0],
    customer_feedback: "",
  });

  // Consumption calculator
  const [calcQuantity, setCalcQuantity] = useState(1);

  // Sew-out form
  const [sewOutForm, setSewOutForm] = useState({
    design_version_id: 0,
    thread_profile_id: "",
    design_file_id: "",
    garment_description: "",
    result: "pass" as string,
    notes: "",
  });

  useEffect(() => {
    loadDesign();
    settingsRepo.get("machine_needle_counts").then((value) => {
      if (value) {
        const first = parseInt(value.split(",")[0]) || 15;
        setMachineNeedles(first);
      }
    });
  }, [id]);

  async function loadDesign() {
    const row = await designRepo.getWithCustomer(Number(id));
    setDesign(row || null);

    const vers = await designRepo.getVersions(Number(id));
    // Reverse to show newest first (repo returns ASC)
    vers.reverse();
    setVersions(vers);

    const fileMap: Record<number, DesignFile[]> = {};
    const profMap: Record<number, ThreadProfile[]> = {};

    for (const v of vers) {
      fileMap[v.id] = await designRepo.getFiles(v.id);

      const profs = await designRepo.getProfiles(v.id);
      for (const p of profs) {
        (p as any).colors = await designRepo.getColors(p.id);
      }
      profMap[v.id] = profs as any;
    }

    setFiles(fileMap);
    setProfiles(profMap);

    const apprs = await designRepo.getApprovals(Number(id));
    setApprovals(apprs);

    const sews = await designRepo.getSewOuts(Number(id));
    setSewOuts(sews);
  }

  async function addVersion() {
    const nextNum = versions.length > 0 ? Math.max(...versions.map((v) => v.version_number)) + 1 : 1;
    const label = prompt("Version label (optional):", `Version ${nextNum}`);
    if (label === null) return;
    await designRepo.createVersion(Number(id), nextNum, label || `Version ${nextNum}`);
    loadDesign();
  }

  const [historyKey, setHistoryKey] = useState(0);
  const openAiChat = useAppStore((s) => s.openAiChat);
  const [confirmProductionReady, setConfirmProductionReady] = useState<number | null>(null);
  const [confirmApproval, setConfirmApproval] = useState<{ approvalId: number; newStatus: string } | null>(null);

  async function markProductionReady(versionId: number) {
    if (!design) return;
    await logStatusChange("design", Number(id), design.status, "production_ready", currentUser?.id);
    await designRepo.clearProductionReady(Number(id));
    await designRepo.setVersionProductionReady(versionId);
    await designRepo.updateStatus(Number(id), "production_ready");
    setConfirmProductionReady(null);
    setHistoryKey((k) => k + 1);
    loadDesign();
  }

  async function addThreadProfile(versionId: number) {
    if (!newProfileName.trim()) return;
    await designRepo.createProfile({ design_version_id: versionId, name: newProfileName.trim() });
    setNewProfileName("");
    setAddingProfileToVersion(null);
    loadDesign();
  }

  async function deleteThreadProfile(profileId: number) {
    if (!(await confirm({ title: "Delete thread profile?", message: "This thread profile and all its colors will be permanently removed.", confirmLabel: "Delete", variant: "danger" }))) return;
    await designRepo.deleteColorsByProfileId(profileId);
    await designRepo.deleteProfile(profileId);
    loadDesign();
  }

  async function handleFileUpload(versionId: number, file: File) {
    const ext = file.name.split(".").pop()?.toUpperCase() || "";
    const variant = await promptDialog({ title: "Variant Label", message: "Optional label for this file (e.g., 'XL sizing', 'dark garments')", placeholder: "e.g., XL sizing" });
    if (variant === null) return; // user cancelled

    // Read file as array buffer and compute SHA-256 hash
    const buffer = await file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const fileHash = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");

    // Write the file to the managed storage directory using Tauri FS
    const storagePath = `designs`;
    const fileName = `${fileHash.slice(0, 8)}_${file.name}`;
    const filePath = `${storagePath}/${fileName}`;

    try {
      // Ensure the designs directory exists in AppData
      const dirExists = await exists(storagePath, { baseDir: BaseDirectory.AppData });
      if (!dirExists) {
        await mkdir(storagePath, { baseDir: BaseDirectory.AppData, recursive: true });
      }

      // Write the file to disk
      await writeFile(filePath, new Uint8Array(buffer), { baseDir: BaseDirectory.AppData });
    } catch (err) {
      debugLog.system("ERROR", "Failed to write file to disk", { error: String(err) });
      // Still save the metadata even if disk write fails (e.g., in dev browser mode)
    }

    await designRepo.createFile({
      design_version_id: versionId,
      file_name: file.name,
      file_path: filePath,
      file_format: ext,
      file_hash: fileHash,
      variant_label: variant || null,
    });

    // Auto-extract stitch metadata if possible
    if (design) {
      const meta = extractMetadata(buffer, ext, file.name);
      if (meta && meta.stitchCount > 0) {
        const updates: Record<string, unknown> = {};
        if (!design.stitch_count && meta.stitchCount) {
          updates.stitch_count = meta.stitchCount;
        }
        if (!design.width_inches && meta.widthInches) {
          updates.width_inches = meta.widthInches;
        }
        if (!design.height_inches && meta.heightInches) {
          updates.height_inches = meta.heightInches;
        }
        if (Object.keys(updates).length > 0) {
          await designRepo.patchMetadata(design.id, updates);
        }
      }
    }

    loadDesign();
  }

  async function removeFile(fileId: number) {
    await designRepo.deactivateFile(fileId);
    loadDesign();
  }

  async function loadFilePreview(fileId: number, filePath: string, format: string) {
    if (filePreviews[fileId] || !supportsPreview(format)) return;
    try {
      const data = await readFile(filePath, { baseDir: BaseDirectory.AppData });
      const preview = generateStitchPreview(data.buffer, format, 200, 200);
      if (preview) {
        setFilePreviews((prev) => ({ ...prev, [fileId]: preview }));
      }
    } catch {
      // File might not exist on disk (e.g., dev mode)
    }
  }

  async function saveApproval() {
    if (!approvalForm.design_version_id || !design?.customer_id) return;
    await designRepo.createApproval({
      design_version_id: approvalForm.design_version_id,
      customer_id: design.customer_id,
      status: approvalForm.status,
      sent_date: approvalForm.sent_date || null,
      customer_feedback: approvalForm.customer_feedback || null,
    });
    setShowApprovalForm(false);
    setApprovalForm({ design_version_id: 0, status: "pending_review", sent_date: new Date().toISOString().split("T")[0], customer_feedback: "" });
    loadDesign();
  }

  async function updateApprovalStatus(approvalId: number, newStatus: string) {
    const approval = approvals.find((a) => a.id === approvalId);
    if (approval) {
      await logStatusChange("design_approval", approvalId, approval.status, newStatus, currentUser?.id);
    }
    await designRepo.updateApprovalStatus(approvalId, newStatus);
    if (newStatus === "approved" && design) {
      await logStatusChange("design", Number(id), design.status, "approved", currentUser?.id);
      await designRepo.updateStatus(Number(id), "approved");
    }
    setConfirmApproval(null);
    setHistoryKey((k) => k + 1);
    loadDesign();
  }

  async function saveSewOut() {
    if (!sewOutForm.design_version_id) return;
    await designRepo.createSewOut({
      design_version_id: sewOutForm.design_version_id,
      thread_profile_id: sewOutForm.thread_profile_id ? Number(sewOutForm.thread_profile_id) : null,
      design_file_id: sewOutForm.design_file_id ? Number(sewOutForm.design_file_id) : null,
      garment_description: sewOutForm.garment_description || null,
      result: sewOutForm.result,
      notes: sewOutForm.notes || null,
    });
    setShowSewOutForm(false);
    setSewOutForm({ design_version_id: 0, thread_profile_id: "", design_file_id: "", garment_description: "", result: "pass", notes: "" });
    loadDesign();
  }

  async function handleDelete() {
    if (!(await confirm({ title: "Delete design?", message: "All versions, files, and thread profiles will be moved to Trash and can be recovered later.", confirmLabel: "Delete", variant: "danger" }))) return;
    await designRepo.remove(Number(id));
    navigate("/designs", { replace: true });
  }

  if (!design) {
    return <div className="p-6"><p className="text-text-muted">Loading...</p></div>;
  }

  // Collect all files and profiles across versions for sew-out form dropdowns
  const allFiles = versions.flatMap((v) => (files[v.id] || []).map((f) => ({ ...f, versionNum: v.version_number })));
  const allProfiles = versions.flatMap((v) => (profiles[v.id] || []).map((p) => ({ ...p, versionNum: v.version_number })));

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <button onClick={() => navigate("/designs")} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> All Designs
      </button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">{design.name}</h1>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[design.status] || ""}`}>
              {design.status.replace("_", " ")}
            </span>
          </div>
          {design.customer_id ? (
            <Link to={`/customers/${design.customer_id}`} className="text-text-muted hover:text-primary text-sm">
              {design.customer_name}
            </Link>
          ) : (
            <span className="text-text-muted text-sm">Stock design</span>
          )}
          <StatusHistory entityType="design" entityId={Number(id)} statusColors={statusColors} refreshKey={historyKey} />
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => openAiChat("design", Number(id))}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg text-sm cursor-pointer hover:bg-surface-alt">
            <Bot size={14} /> AI
          </button>
          <button onClick={() => navigate(`/designs/${id}/edit`)}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
            <Edit size={14} /> Edit
          </button>
          <button onClick={handleDelete}
            className="flex items-center gap-2 border border-danger/30 text-danger px-3 py-1.5 rounded-lg hover:bg-danger-light text-sm cursor-pointer">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Design info */}
      <div className="bg-surface rounded-lg border border-border p-4 mb-6 grid grid-cols-4 gap-4 text-sm">
        <div><span className="text-text-muted">Placement:</span><br />{design.placement || "—"}</div>
        <div><span className="text-text-muted">Size:</span><br />{design.width_inches && design.height_inches ? `${design.width_inches}" x ${design.height_inches}"` : "—"}</div>
        <div><span className="text-text-muted">Stitches:</span><br />{design.stitch_count?.toLocaleString() || "—"}</div>
        <div><span className="text-text-muted">Versions:</span><br />{versions.length}</div>
        {design.description && (
          <div className="col-span-4"><span className="text-text-muted">Description:</span><br />{design.description}</div>
        )}
        {design.notes && (
          <div className="col-span-4"><span className="text-text-muted">Notes:</span><br /><span className="whitespace-pre-line">{design.notes}</span></div>
        )}
      </div>

      {/* Thread Consumption Calculator */}
      {design.stitch_count && design.stitch_count > 0 && (() => {
        const est = estimateConsumption(design.stitch_count, calcQuantity);
        // Count total thread colors across all profiles
        const allProfiles = Object.values(profiles).flat();
        const totalColors = allProfiles.length;
        return (
          <div className="bg-surface rounded-lg border border-border p-4 mb-6">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Thread Consumption Estimate</h3>
              <div className="flex items-center gap-2 text-sm">
                <span className="text-text-muted">Qty:</span>
                <input
                  type="number" min={1} value={calcQuantity}
                  onChange={(e) => setCalcQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-16 border border-border rounded px-2 py-1 text-sm text-center"
                />
              </div>
            </div>
            <div className="grid grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-text-muted">Top Thread</span>
                <div className="font-medium">{est.topThreadMeters.toFixed(1)}m</div>
              </div>
              <div>
                <span className="text-text-muted">Bobbin Thread</span>
                <div className="font-medium">{est.bobbinThreadMeters.toFixed(1)}m</div>
              </div>
              <div>
                <span className="text-text-muted">Total Thread</span>
                <div className="font-medium">{est.totalMeters.toFixed(1)}m</div>
              </div>
              <div>
                <span className="text-text-muted">Per Color (est.)</span>
                <div className="font-medium">
                  {totalColors > 0 ? `${metersPerColor(est.topThreadMeters, totalColors).toFixed(1)}m` : "—"}
                </div>
              </div>
            </div>
            <p className="text-xs text-text-muted mt-2">
              Based on {design.stitch_count.toLocaleString()} stitches × {calcQuantity} pcs. Rates configurable in Settings.
            </p>
          </div>
        );
      })()}

      {/* Images */}
      <div className="bg-surface rounded-lg border border-border p-4 mb-6">
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide mb-3">Images</h3>
        <ImageUploader entityType="design" entityId={design.id} />
      </div>

      {/* Versions */}
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold">Versions</h2>
        <button onClick={addVersion} className="flex items-center gap-1 text-sm text-primary hover:text-primary-hover cursor-pointer">
          <Plus size={14} /> New Version
        </button>
      </div>

      {versions.map((v) => (
        <div key={v.id} className="bg-surface rounded-lg border border-border mb-4">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <h3 className="font-medium text-sm">v{v.version_number}</h3>
              {v.label && <span className="text-xs text-text-muted">— {v.label}</span>}
              {v.is_production_ready === 1 && (
                <span className="flex items-center gap-1 text-xs text-success font-medium">
                  <CheckCircle size={12} /> Production Ready
                </span>
              )}
            </div>
            {v.is_production_ready !== 1 && (
              confirmProductionReady === v.id ? (
                <StatusConfirm
                  newStatus="production ready"
                  badgeClass={statusColors["production_ready"]}
                  onConfirm={() => markProductionReady(v.id)}
                  onCancel={() => setConfirmProductionReady(null)}
                />
              ) : (
                <button onClick={() => setConfirmProductionReady(v.id)}
                  className="text-xs text-primary hover:text-primary-hover cursor-pointer">
                  Mark production ready
                </button>
              )
            )}
          </div>

          {/* Files */}
          <div className="px-4 py-3 border-b border-border">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-text-muted uppercase tracking-wide">Stitch Files</span>
              <label className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer">
                <Upload size={12} /> Upload
                <input type="file" className="hidden" accept=".dst,.isi,.pes,.jef,.exp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(v.id, file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            {(files[v.id] || []).length === 0 ? (
              <p className="text-xs text-text-muted">No files uploaded</p>
            ) : (
              <div className="space-y-1">
                {(files[v.id] || []).map((f) => (
                  <div key={f.id}>
                    <div className="flex items-center justify-between text-sm bg-surface-alt rounded px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono bg-border px-1.5 py-0.5 rounded">{f.file_format}</span>
                        <span>{f.file_name}</span>
                        {f.variant_label && <span className="text-xs text-text-muted">({f.variant_label})</span>}
                        {f.file_hash && <span className="text-xs text-text-muted font-mono">{f.file_hash.slice(0, 8)}</span>}
                      </div>
                      <div className="flex items-center gap-1">
                        {supportsPreview(f.file_format) && (
                          <button
                            onClick={() => loadFilePreview(f.id, f.file_path, f.file_format)}
                            className="text-xs text-primary hover:text-primary-hover cursor-pointer px-1"
                            title="Preview stitch pattern"
                          >
                            {filePreviews[f.id] ? "Hide" : "Preview"}
                          </button>
                        )}
                        <button onClick={() => removeFile(f.id)} className="text-text-muted hover:text-danger cursor-pointer p-1" title="Remove file">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    {filePreviews[f.id] && (
                      <div className="mt-1 flex justify-center">
                        <img src={filePreviews[f.id]} alt={`Preview of ${f.file_name}`}
                          className="rounded border border-border" style={{ width: 200, height: 200 }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Thread Profiles with full color editing */}
          <div className="px-4 py-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-text-muted uppercase tracking-wide">Thread Profiles</span>
              <button onClick={() => setAddingProfileToVersion(addingProfileToVersion === v.id ? null : v.id)}
                className="text-xs text-primary hover:text-primary-hover cursor-pointer">
                <Plus size={12} className="inline" /> Add Profile
              </button>
            </div>

            {addingProfileToVersion === v.id && (
              <div className="flex gap-2 mb-2">
                <input type="text" value={newProfileName} onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="Profile name (e.g., Standard colors)"
                  className="flex-1 border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary" />
                <button onClick={() => addThreadProfile(v.id)}
                  className="text-xs bg-primary text-white px-3 py-1 rounded hover:bg-primary-hover cursor-pointer">Save</button>
                <button onClick={() => { setAddingProfileToVersion(null); setNewProfileName(""); }}
                  className="text-xs border border-border px-3 py-1 rounded hover:bg-surface-alt cursor-pointer">Cancel</button>
              </div>
            )}

            {(profiles[v.id] || []).length === 0 && addingProfileToVersion !== v.id && (
              <p className="text-xs text-text-muted">No thread profiles — add one to track needle/color assignments</p>
            )}

            <div className="space-y-2">
              {(profiles[v.id] || []).map((p) => (
                <ThreadColorEditor
                  key={p.id}
                  profileId={p.id}
                  profileName={p.name}
                  variantLabel={p.variant_label}
                  colors={p.colors}
                  maxNeedles={machineNeedles}
                  onUpdate={loadDesign}
                  onDeleteProfile={() => deleteThreadProfile(p.id)}
                />
              ))}
            </div>
          </div>
        </div>
      ))}

      {/* Approvals */}
      <div className="bg-surface rounded-lg border border-border mb-4">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <ClipboardCheck size={14} /> Design Approvals ({approvals.length})
          </h3>
          {design.customer_id && (
            <button onClick={() => {
              setApprovalForm((f) => ({ ...f, design_version_id: versions[0]?.id || 0 }));
              setShowApprovalForm(!showApprovalForm);
            }} className="text-xs text-primary hover:text-primary-hover cursor-pointer flex items-center gap-1">
              <Plus size={12} /> New Approval
            </button>
          )}
        </div>

        {showApprovalForm && (
          <div className="px-4 py-3 border-b border-border bg-info-light">
            <div className="grid grid-cols-3 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Version</label>
                <select value={approvalForm.design_version_id}
                  onChange={(e) => setApprovalForm((f) => ({ ...f, design_version_id: Number(e.target.value) }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value={0}>Select version...</option>
                  {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} — {v.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status</label>
                <select value={approvalForm.status}
                  onChange={(e) => setApprovalForm((f) => ({ ...f, status: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value="pending_review">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="revision_requested">Revision Requested</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Date Sent</label>
                <input type="date" value={approvalForm.sent_date}
                  onChange={(e) => setApprovalForm((f) => ({ ...f, sent_date: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <div className="mb-2">
              <label className="block text-xs font-medium mb-1">Customer Feedback</label>
              <textarea value={approvalForm.customer_feedback} rows={2} placeholder="What did the customer say?"
                onChange={(e) => setApprovalForm((f) => ({ ...f, customer_feedback: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary resize-none" />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowApprovalForm(false)} className="text-xs px-3 py-1 border border-border rounded hover:bg-surface-alt cursor-pointer">Cancel</button>
              {design.customer_email && approvalForm.design_version_id > 0 && (
                <button
                  onClick={async () => {
                    const ver = versions.find((v) => v.id === approvalForm.design_version_id);
                    const result = await sendProofEmail({
                      customerEmail: design.customer_email!,
                      customerName: design.customer_name || "Customer",
                      designName: design.name,
                      versionLabel: ver ? `v${ver.version_number}${ver.label ? ` — ${ver.label}` : ""}` : "Latest",
                      designId: design.id,
                    });
                    if (result.method === "smtp") {
                      addToast(result.sent ? "success" : "error", result.sent ? "Proof email sent" : `Email failed: ${result.error}`);
                    }
                  }}
                  className="flex items-center gap-1 text-xs border border-primary text-primary px-3 py-1 rounded hover:bg-info-light cursor-pointer">
                  <Send size={11} /> Email Proof
                </button>
              )}
              <button onClick={saveApproval} disabled={!approvalForm.design_version_id}
                className="flex items-center gap-1 text-xs bg-primary text-white px-3 py-1 rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
                <Save size={11} /> Save
              </button>
            </div>
          </div>
        )}

        {approvals.length === 0 && !showApprovalForm ? (
          <p className="px-4 py-4 text-center text-xs text-text-muted">
            {design.customer_id ? "No approval records yet — send a proof to start tracking" : "Set a customer on this design to track approvals"}
          </p>
        ) : (
          <div className="divide-y divide-border">
            {approvals.map((a) => (
              <div key={a.id} className="px-4 py-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-text-muted font-mono">v{a.version_number}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${approvalColors[a.status] || ""}`}>
                      {a.status.replace(/_/g, " ")}
                    </span>
                    {a.customer_feedback && <span className="text-text-muted">"{a.customer_feedback}"</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-text-muted">{a.sent_date || a.created_at}</span>
                    {design.customer_email && (
                      <button
                        onClick={async () => {
                          const ver = versions.find((v) => v.id === a.design_version_id);
                          const result = await sendProofEmail({
                            customerEmail: design.customer_email!,
                            customerName: design.customer_name || "Customer",
                            designName: design.name,
                            versionLabel: ver ? `v${ver.version_number}${ver.label ? ` — ${ver.label}` : ""}` : `v${a.version_number}`,
                            designId: design.id,
                          });
                          if (result.method === "smtp") {
                            addToast(result.sent ? "success" : "error", result.sent ? "Proof email sent" : `Email failed: ${result.error}`);
                          }
                        }}
                        className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer"
                        title="Email proof to customer"
                      >
                        <Send size={11} /> Email
                      </button>
                    )}
                    {a.status === "pending_review" && (
                      confirmApproval?.approvalId === a.id ? (
                        <StatusConfirm
                          newStatus={confirmApproval.newStatus}
                          badgeClass={approvalColors[confirmApproval.newStatus]}
                          onConfirm={() => updateApprovalStatus(a.id, confirmApproval.newStatus)}
                          onCancel={() => setConfirmApproval(null)}
                        />
                      ) : (
                        <div className="flex gap-1">
                          <button onClick={() => setConfirmApproval({ approvalId: a.id, newStatus: "approved" })}
                            className="text-xs text-success hover:text-green-700 cursor-pointer">Approve</button>
                          <button onClick={() => setConfirmApproval({ approvalId: a.id, newStatus: "revision_requested" })}
                            className="text-xs text-warning hover:text-yellow-700 cursor-pointer">Revision</button>
                          <button onClick={() => setConfirmApproval({ approvalId: a.id, newStatus: "rejected" })}
                            className="text-xs text-danger hover:text-red-700 cursor-pointer">Reject</button>
                        </div>
                      )
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sew-Outs */}
      <div className="bg-surface rounded-lg border border-border">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Send size={14} /> Sew-Outs ({sewOuts.length})
          </h3>
          <button onClick={() => {
            setSewOutForm((f) => ({ ...f, design_version_id: versions[0]?.id || 0 }));
            setShowSewOutForm(!showSewOutForm);
          }} className="text-xs text-primary hover:text-primary-hover cursor-pointer flex items-center gap-1">
            <Plus size={12} /> Log Sew-Out
          </button>
        </div>

        {showSewOutForm && (
          <div className="px-4 py-3 border-b border-border bg-success-light">
            <div className="grid grid-cols-3 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Version *</label>
                <select value={sewOutForm.design_version_id}
                  onChange={(e) => setSewOutForm((f) => ({ ...f, design_version_id: Number(e.target.value) }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value={0}>Select version...</option>
                  {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} — {v.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Stitch File Used</label>
                <select value={sewOutForm.design_file_id}
                  onChange={(e) => setSewOutForm((f) => ({ ...f, design_file_id: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value="">Select file...</option>
                  {allFiles.map((f) => <option key={f.id} value={f.id}>v{f.versionNum}: {f.file_name}{f.variant_label ? ` (${f.variant_label})` : ""}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Thread Profile Used</label>
                <select value={sewOutForm.thread_profile_id}
                  onChange={(e) => setSewOutForm((f) => ({ ...f, thread_profile_id: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value="">Select profile...</option>
                  {allProfiles.map((p) => <option key={p.id} value={p.id}>v{p.versionNum}: {p.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Garment Description</label>
                <input type="text" value={sewOutForm.garment_description} placeholder="e.g., black Gildan 18500, size L"
                  onChange={(e) => setSewOutForm((f) => ({ ...f, garment_description: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Result *</label>
                <select value={sewOutForm.result}
                  onChange={(e) => setSewOutForm((f) => ({ ...f, result: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value="pass">Pass</option>
                  <option value="fail">Fail</option>
                  <option value="needs_adjustment">Needs Adjustment</option>
                </select>
              </div>
            </div>
            <div className="mb-2">
              <label className="block text-xs font-medium mb-1">Notes</label>
              <textarea value={sewOutForm.notes} rows={2} placeholder="Observations — registration, density, color match, pull compensation..."
                onChange={(e) => setSewOutForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary resize-none" />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowSewOutForm(false)} className="text-xs px-3 py-1 border border-border rounded hover:bg-surface-alt cursor-pointer">Cancel</button>
              <button onClick={saveSewOut} disabled={!sewOutForm.design_version_id}
                className="flex items-center gap-1 text-xs bg-primary text-white px-3 py-1 rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
                <Save size={11} /> Log Sew-Out
              </button>
            </div>
          </div>
        )}

        {sewOuts.length === 0 && !showSewOutForm ? (
          <p className="px-4 py-4 text-center text-xs text-text-muted">
            No sew-outs logged yet — test a design and record the results here
          </p>
        ) : (
          <div className="divide-y divide-border">
            {sewOuts.map((s) => (
              <div key={s.id} className="px-4 py-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-text-muted font-mono">v{s.version_number}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    s.result === "pass" ? "bg-green-100 text-green-700" :
                    s.result === "fail" ? "bg-red-100 text-red-700" :
                    "bg-yellow-100 text-yellow-700"
                  }`}>{s.result.replace("_", " ")}</span>
                  {s.garment_description && <span className="text-text-muted">{s.garment_description}</span>}
                  {s.file_name && <span className="text-xs text-text-muted">file: {s.file_name}</span>}
                  {s.profile_name && <span className="text-xs text-text-muted">colors: {s.profile_name}</span>}
                  <span className="text-xs text-text-muted ml-auto">{s.created_at}</span>
                </div>
                {s.notes && <p className="text-xs text-text-muted mt-1">{s.notes}</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Chat is now in the persistent drawer — see AIChatDrawer */}
    </div>
  );
}
