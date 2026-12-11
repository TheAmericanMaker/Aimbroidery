import { useState } from "react";
import { ProductLogo } from "./ProductLogo";
import { PasswordInput } from "./PasswordInput";
import { useAppStore } from "../lib/store";

export function InitialOwnerSetup() {
  const createInitialOwner = useAppStore((state) => state.createInitialOwner);
  const [username, setUsername] = useState("owner");
  const [displayName, setDisplayName] = useState("Shop Owner");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [trustWorkstation, setTrustWorkstation] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setSaving(true);
    const result = await createInitialOwner(
      { username, displayName, password, confirmPassword },
      trustWorkstation,
    );
    if (!result.success) setError(result.error ?? "Owner setup failed");
    setSaving(false);
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-md bg-card border border-border rounded-xl p-6 space-y-4 shadow-xl">
        <div className="flex items-center gap-3">
          <ProductLogo size={40} />
          <div>
            <h1 className="text-xl font-bold text-text">Create the owner account</h1>
            <p className="text-sm text-text-muted">Set credentials before using this installation.</p>
          </div>
        </div>
        {error && <div className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</div>}
        <label className="block text-sm font-medium text-text">
          Username
          <input className="mt-1 w-full border border-border rounded px-3 py-2 bg-surface" value={username} onChange={(event) => setUsername(event.target.value)} autoFocus required />
        </label>
        <label className="block text-sm font-medium text-text">
          Display name
          <input className="mt-1 w-full border border-border rounded px-3 py-2 bg-surface" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </label>
        <div>
          <label htmlFor="owner-password" className="block text-sm font-medium text-text">Password</label>
          <PasswordInput id="owner-password" className="mt-1 w-full border border-border rounded px-3 py-2 bg-surface" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 12 characters" autoComplete="new-password" required />
        </div>
        <div>
          <label htmlFor="owner-confirm-password" className="block text-sm font-medium text-text">Confirm password</label>
          <PasswordInput id="owner-confirm-password" className="mt-1 w-full border border-border rounded px-3 py-2 bg-surface" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" required />
        </div>
        <label className="flex items-start gap-2 text-sm text-text-muted">
          <input type="checkbox" className="mt-1" checked={trustWorkstation} onChange={(event) => setTrustWorkstation(event.target.checked)} />
          <span>
            <strong className="text-text">Trust this workstation</strong><br />
            Automatically sign in this owner on this device. Leave off on shared computers.
          </span>
        </label>
        <button type="submit" disabled={saving} className="w-full bg-primary text-white rounded px-4 py-2 font-medium disabled:opacity-50">
          {saving ? "Creating account..." : "Create Owner Account"}
        </button>
      </form>
    </div>
  );
}
