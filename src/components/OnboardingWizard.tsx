import { useState, useRef } from "react";
import { ChevronRight, ChevronLeft, Building2, Wrench, Receipt, Check, ImagePlus, X } from "lucide-react";
import { settingsRepo } from "../lib/repositories";
import { saveLogoFile } from "../lib/images";

interface OnboardingWizardProps {
  onComplete: () => void;
}

const STEPS = ["Business Info", "Machines", "Invoicing", "Done"] as const;

export function OnboardingWizard({ onComplete }: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  // Business info
  const [businessName, setBusinessName] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [businessPhone, setBusinessPhone] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Machines
  const [machines, setMachines] = useState([
    { name: "Machine 1", needles: 15 },
  ]);

  // Invoicing
  const [taxRate, setTaxRate] = useState("6");
  const [invoicePrefix, setInvoicePrefix] = useState("INV-");
  const [paymentWindowDays, setPaymentWindowDays] = useState("15");

  function addMachine() {
    setMachines((m) => [...m, { name: `Machine ${m.length + 1}`, needles: 15 }]);
  }

  function removeMachine(i: number) {
    setMachines((m) => m.filter((_, idx) => idx !== i));
  }

  async function finish() {
    setSaving(true);
    try {
      // Save business info
      await settingsRepo.set("business_name", businessName);
      await settingsRepo.set("business_address", businessAddress);
      await settingsRepo.set("business_phone", businessPhone);
      await settingsRepo.set("business_email", businessEmail);

      // Save logo
      if (logoFile) {
        const path = await saveLogoFile(logoFile);
        await settingsRepo.set("business_logo_path", path);
      }

      // Save machines
      const names = machines.map((m) => m.name).join(",");
      const needles = machines.map((m) => m.needles).join(",");
      await settingsRepo.set("machine_names", names);
      await settingsRepo.set("machine_needle_counts", needles);

      // Save invoicing
      await settingsRepo.set("default_tax_rate", String(Number(taxRate) / 100));
      await settingsRepo.set("invoice_number_prefix", invoicePrefix);
      await settingsRepo.set("payment_window_days", paymentWindowDays);

      // Mark onboarding complete
      await settingsRepo.set("onboarding_completed", "true");

      onComplete();
    } catch (err) {
      console.error("Onboarding save error:", err);
    }
    setSaving(false);
  }

  const canAdvance =
    step === 0 ? businessName.trim().length > 0 :
    step === 1 ? machines.length > 0 && machines.every((m) => m.name.trim()) :
    true;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
      <div className="bg-surface rounded-xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
        {/* Header */}
        <div className="bg-primary/10 px-6 py-4 border-b border-border">
          <h2 className="text-lg font-bold">Welcome to Aimbroidery</h2>
          <p className="text-sm text-text-muted">Let's set up your shop in a few quick steps.</p>
        </div>

        {/* Step indicators */}
        <div className="flex items-center gap-1 px-6 pt-4">
          {STEPS.map((label, i) => (
            <div key={label} className="flex items-center gap-1">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  i < step ? "bg-primary text-white" :
                  i === step ? "bg-primary text-white" :
                  "bg-surface-alt text-text-muted border border-border"
                }`}
              >
                {i < step ? <Check size={12} /> : i + 1}
              </div>
              <span className={`text-xs ${i === step ? "font-semibold" : "text-text-muted"}`}>{label}</span>
              {i < STEPS.length - 1 && <div className="w-4 h-px bg-border mx-1" />}
            </div>
          ))}
        </div>

        {/* Content */}
        <div className="px-6 py-5 space-y-4 min-h-[260px]">
          {step === 0 && (
            <>
              <div className="flex items-center gap-2 text-sm font-semibold mb-3">
                <Building2 size={16} /> Business Information
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Business Name *</label>
                <input
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="My Embroidery Shop"
                  className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Address</label>
                <input
                  type="text"
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                  placeholder="123 Main St, City, State ZIP"
                  className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Phone</label>
                  <input
                    type="text"
                    value={businessPhone}
                    onChange={(e) => setBusinessPhone(e.target.value)}
                    placeholder="(555) 123-4567"
                    className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Email</label>
                  <input
                    type="email"
                    value={businessEmail}
                    onChange={(e) => setBusinessEmail(e.target.value)}
                    placeholder="shop@example.com"
                    className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Logo (optional)</label>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setLogoFile(file);
                    if (file) {
                      setLogoPreview(URL.createObjectURL(file));
                    } else {
                      setLogoPreview(null);
                    }
                  }}
                />
                {logoPreview ? (
                  <div className="relative w-24 h-24 group">
                    <img
                      src={logoPreview}
                      alt="Logo preview"
                      className="w-24 h-24 rounded-lg object-contain border border-border bg-surface-alt cursor-pointer"
                      onClick={() => logoInputRef.current?.click()}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setLogoFile(null);
                        setLogoPreview(null);
                        if (logoInputRef.current) logoInputRef.current.value = "";
                      }}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-danger text-danger-foreground rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div
                    onClick={() => logoInputRef.current?.click()}
                    className="w-24 h-24 rounded-lg border-2 border-dashed border-border hover:border-primary bg-surface-alt flex flex-col items-center justify-center cursor-pointer transition-colors text-text-muted hover:text-primary"
                  >
                    <ImagePlus size={20} />
                    <span className="text-[10px] mt-1">Add Logo</span>
                  </div>
                )}
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="flex items-center gap-2 text-sm font-semibold mb-3">
                <Wrench size={16} /> Embroidery Machines
              </div>
              <p className="text-xs text-text-muted">
                Add your machines so you can assign orders to them in the production queue.
              </p>
              {machines.map((m, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={m.name}
                    onChange={(e) => setMachines((ms) => ms.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}
                    placeholder="Machine name"
                    className="flex-1 border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      value={m.needles}
                      onChange={(e) => setMachines((ms) => ms.map((x, j) => j === i ? { ...x, needles: Number(e.target.value) } : x))}
                      className="w-16 border border-border rounded px-2 py-2 text-sm bg-surface text-center"
                      min={1}
                    />
                    <span className="text-xs text-text-muted">needles</span>
                  </div>
                  {machines.length > 1 && (
                    <button onClick={() => removeMachine(i)} className="text-xs text-danger hover:underline cursor-pointer">
                      Remove
                    </button>
                  )}
                </div>
              ))}
              <button
                onClick={addMachine}
                className="text-xs text-primary hover:underline cursor-pointer"
              >
                + Add another machine
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex items-center gap-2 text-sm font-semibold mb-3">
                <Receipt size={16} /> Invoice Defaults
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Tax Rate (%)</label>
                  <input
                    type="number"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                    step="0.1"
                    className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Invoice Prefix</label>
                  <input
                    type="text"
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value)}
                    placeholder="INV-"
                    className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Payment Window (days)</label>
                <input
                  type="number"
                  value={paymentWindowDays}
                  onChange={(e) => setPaymentWindowDays(e.target.value)}
                  className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                />
                <p className="text-xs text-text-muted mt-1">Number of days after invoice date before payment is due.</p>
              </div>
              <p className="text-xs text-text-muted mt-2">
                You can change all of these later in Settings.
              </p>
            </>
          )}

          {step === 3 && (
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <Check size={32} className="text-primary" />
              </div>
              <h3 className="text-lg font-semibold mb-2">You're all set!</h3>
              <p className="text-sm text-text-muted">
                <strong>{businessName}</strong> is ready to go. Start by adding your first customer or creating an order.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex items-center justify-between">
          <button
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="flex items-center gap-1 text-sm text-text-muted hover:text-text disabled:opacity-30 cursor-pointer disabled:cursor-default"
          >
            <ChevronLeft size={14} /> Back
          </button>

          {step < 3 ? (
            <button
              onClick={() => setStep((s) => s + 1)}
              disabled={!canAdvance}
              className="flex items-center gap-1 bg-primary text-white px-5 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              Next <ChevronRight size={14} />
            </button>
          ) : (
            <button
              onClick={finish}
              disabled={saving}
              className="flex items-center gap-1 bg-primary text-white px-5 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              {saving ? "Saving..." : "Get Started"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
