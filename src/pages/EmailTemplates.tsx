import { useEffect, useState } from "react";
import { ArrowLeft, Save, Check, Mail } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  getAllTemplates,
  saveTemplate,
  interpolate,
  type EmailTemplate,
  type TemplateType,
} from "../lib/emailTemplates";

const TEMPLATE_TYPES: { type: TemplateType; label: string; description: string }[] = [
  { type: "proof_request", label: "Proof Request", description: "Emailed when sending a design proof to a customer" },
  { type: "approval_confirmed", label: "Approval Confirmed", description: "Emailed when a design is approved" },
  { type: "revision_request", label: "Revision Requested", description: "Emailed when revisions are requested" },
  { type: "order_status_quote", label: "Order: Quote Ready", description: "Order status notification: quote" },
  { type: "order_status_approved", label: "Order: Approved", description: "Order status notification: approved" },
  { type: "order_status_in_production", label: "Order: In Production", description: "Order status notification: in production" },
  { type: "order_status_completed", label: "Order: Complete", description: "Order status notification: complete" },
  { type: "order_status_delivered", label: "Order: Delivered", description: "Order status notification: delivered" },
];

const SAMPLE_VARS: Record<string, string> = {
  customer_name: "Jane Smith",
  design_name: "Company Logo",
  version: "v2",
  order_number: "ORD-1042",
  status: "in_production",
  business_signature: "Best regards,\nYour Business\nPhone: (555) 555-5555\nEmail: info@business.com",
};

const ALL_VARIABLES = [
  "{{customer_name}}",
  "{{design_name}}",
  "{{version}}",
  "{{order_number}}",
  "{{business_signature}}",
];

export function EmailTemplates() {
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [selectedType, setSelectedType] = useState<TemplateType>("proof_request");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    getAllTemplates().then(setTemplates);
  }, []);

  const current = templates.find((t) => t.template_type === selectedType);

  useEffect(() => {
    if (current) {
      setSubject(current.subject_template);
      setBody(current.body_template);
      setDirty(false);
      setSaved(false);
    }
  }, [current?.id, selectedType]);

  function handleSelect(type: TemplateType) {
    setSelectedType(type);
  }

  function handleSubjectChange(val: string) {
    setSubject(val);
    setDirty(true);
    setSaved(false);
  }

  function handleBodyChange(val: string) {
    setBody(val);
    setDirty(true);
    setSaved(false);
  }

  async function handleSave() {
    if (!current) return;
    await saveTemplate(current.id, subject, body);
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === current.id ? { ...t, subject_template: subject, body_template: body } : t
      )
    );
    setSaved(true);
    setDirty(false);
    setTimeout(() => setSaved(false), 2000);
  }

  const previewSubject = interpolate(subject, SAMPLE_VARS);
  const previewBody = interpolate(body, SAMPLE_VARS);

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <button
          onClick={() => navigate("/settings")}
          className="flex items-center gap-1 text-sm text-text-muted hover:text-text transition-colors cursor-pointer"
        >
          <ArrowLeft size={16} />
          Settings
        </button>
        <span className="text-text-muted">/</span>
        <h1 className="text-2xl font-bold">Email Templates</h1>
      </div>

      <div className="flex gap-6">
        {/* Template type list */}
        <div className="w-56 shrink-0">
          <div className="bg-surface rounded-lg border border-border overflow-hidden">
            {TEMPLATE_TYPES.map(({ type, label }) => (
              <button
                key={type}
                onClick={() => handleSelect(type)}
                className={`w-full text-left px-4 py-3 text-sm border-b border-border last:border-b-0 transition-colors cursor-pointer ${
                  selectedType === type
                    ? "bg-primary text-white"
                    : "hover:bg-surface-alt"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Editor + preview */}
        <div className="flex-1 min-w-0 space-y-4">
          {current ? (
            <>
              <div className="bg-surface rounded-lg border border-border p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Mail size={16} className="text-primary" />
                    <h2 className="font-semibold">
                      {TEMPLATE_TYPES.find((t) => t.type === selectedType)?.label}
                    </h2>
                  </div>
                  <p className="text-xs text-text-muted">
                    {TEMPLATE_TYPES.find((t) => t.type === selectedType)?.description}
                  </p>
                </div>

                <div className="text-xs text-text-muted bg-surface-alt rounded px-3 py-2">
                  <span className="font-medium">Available variables: </span>
                  {ALL_VARIABLES.join("  ")}
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">Subject</label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => handleSubjectChange(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary font-mono"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">Body</label>
                  <textarea
                    value={body}
                    onChange={(e) => handleBodyChange(e.target.value)}
                    rows={12}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary font-mono resize-y"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    onClick={handleSave}
                    disabled={!dirty && !saved}
                    className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer disabled:opacity-40"
                  >
                    {saved ? <><Check size={14} /> Saved!</> : <><Save size={14} /> Save Template</>}
                  </button>
                </div>
              </div>

              {/* Preview */}
              <div className="bg-surface rounded-lg border border-border p-5 space-y-3">
                <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">
                  Preview (sample values)
                </h3>
                <div className="space-y-1">
                  <p className="text-xs text-text-muted font-medium">Subject:</p>
                  <p className="text-sm font-medium">{previewSubject}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-text-muted font-medium">Body:</p>
                  <pre className="text-sm whitespace-pre-wrap font-sans bg-surface-alt rounded px-3 py-3 border border-border">
                    {previewBody}
                  </pre>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-surface rounded-lg border border-border p-10 text-center text-text-muted text-sm">
              Loading templates…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
