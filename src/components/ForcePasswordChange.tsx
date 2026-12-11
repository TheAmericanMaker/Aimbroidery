import { useState } from "react";
import { useAppStore } from "../lib/store";
import { hashPassword, validatePassword } from "../lib/auth";
import * as userRepo from "../lib/repositories/userRepository";
import { PasswordInput } from "./PasswordInput";

/**
 * Modal overlay that forces the user to set a new password before
 * they can use the application. Shown when `must_change_password` is set
 * on their user record (for example, an account migrated from an older installation).
 */
export function ForcePasswordChange() {
  const currentUser = useAppStore((s) => s.currentUser);
  const setMustChangePassword = useAppStore((s) => s.setMustChangePassword);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  if (!currentUser) return null;
  const currentUserId = currentUser.id;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const passwordValidation = validatePassword(newPassword);
    if (!passwordValidation.valid) {
      setError(passwordValidation.error);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      const hash = await hashPassword(newPassword);
      await userRepo.update(currentUserId, { password_hash: hash });
      await userRepo.clearMustChangePassword(currentUserId);
      setMustChangePassword(false);
    } catch (err: any) {
      setError(err.message || "Failed to update password");
    }
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 z-[9999] bg-white dark:bg-gray-950 flex items-center justify-center">
      <div className="bg-card border border-border rounded-lg shadow-xl w-full max-w-md p-6">
        <h2 className="text-lg font-bold text-text mb-2">Set Your Password</h2>
        <p className="text-sm text-text-muted mb-4">
          This account must set a new password before continuing.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-sm rounded px-3 py-2">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="new-password" className="block text-sm font-medium text-text mb-1">New Password</label>
            <PasswordInput
              id="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary bg-surface text-text"
              placeholder="At least 12 characters"
              autoComplete="new-password"
              autoFocus
              required
            />
          </div>

          <div>
            <label htmlFor="confirm-new-password" className="block text-sm font-medium text-text mb-1">Confirm Password</label>
            <PasswordInput
              id="confirm-new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary bg-surface text-text"
              autoComplete="new-password"
              required
            />
          </div>

          <button
            type="submit"
            disabled={saving || !newPassword || !confirmPassword}
            className="w-full bg-primary text-white rounded px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Set Password & Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}
