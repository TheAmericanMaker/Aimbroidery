import { useState } from "react";
import { useAppStore } from "../lib/store";
import { ProductLogo } from "../components/ProductLogo";
import { PasswordInput } from "../components/PasswordInput";
import * as userRepo from "../lib/repositories/userRepository";

export function Login() {
  const login = useAppStore((s) => s.login);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [showForgotHelp, setShowForgotHelp] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setHint(null);
    setLoading(true);

    const result = await login(username, password);
    if (!result.success) {
      setError(result.error || "Login failed");
      // Fetch password hint for the entered username
      if (username.trim()) {
        const h = await userRepo.getPasswordHint(username.trim());
        setHint(h);
      }
    }
    setLoading(false);
  }

  async function handleForgotPassword() {
    setShowForgotHelp(true);
    setHint(null);
    if (username.trim()) {
      const h = await userRepo.getPasswordHint(username.trim());
      setHint(h);
    }
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3 mb-2">
            <ProductLogo size={40} />
            <h1 className="text-2xl font-bold text-text">Aimbroidery</h1>
          </div>
          <p className="text-text-muted text-sm">Sign in to your account</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-card border border-border rounded-lg p-6 space-y-4">
          {error && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-sm rounded px-3 py-2">
              {error}
            </div>
          )}

          {hint && (
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 text-sm rounded px-3 py-2">
              <span className="font-medium">Password hint:</span> {hint}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-text mb-1">Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary bg-surface text-text"
              placeholder="e.g. owner"
              autoFocus
              required
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-text mb-1">Password</label>
            <PasswordInput
              id="login-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary bg-surface text-text"
              autoComplete="current-password"
              required
            />
          </div>

          <button
            type="submit"
            disabled={loading || !username || !password}
            className="w-full bg-primary text-white rounded px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>

          <div className="text-center">
            <button
              type="button"
              onClick={handleForgotPassword}
              className="text-xs text-primary hover:text-primary-hover cursor-pointer"
            >
              Forgot password?
            </button>
          </div>

          {showForgotHelp && (
            <div className="bg-surface border border-border rounded px-3 py-2 text-xs text-text-muted space-y-1">
              {hint && (
                <p><span className="font-medium text-text">Password hint:</span> {hint}</p>
              )}
              {!hint && username.trim() && (
                <p>No password hint set for this account.</p>
              )}
              {!username.trim() && (
                <p>Enter your username above to see your password hint.</p>
              )}
              <p>Contact your shop owner or admin to reset your password.</p>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
