import { create } from "zustand";

import { settingsRepo, userRepo } from "./repositories";
import {
  getTrustedWorkstationUserId,
  hashPassword,
  setTrustedWorkstationUserId,
  validateOwnerCredentials,
  verifyPassword,
  type OwnerCredentials,
} from "./auth";
import { registerSession, endSession } from "./workstationSession";

import { debugLog } from "./debugLogger";
import type { AIUsageResponse } from "../../shared/types";
import { fetchAIUsage } from "./ai/budgetSync";

/**
 * Global application state managed by Zustand.
 *
 * This store holds cross-cutting state that multiple components need:
 * - Current user context (for multi-user auth)
 * - App-wide status indicators (sync status, etc.)
 * - AI chat drawer, debug console, sidebar
 */

export interface AppUser {
  id: number;
  name: string;
  role: "owner" | "manager" | "operator";
}

export interface AppState {
  // Auth & current user
  currentUser: AppUser | null;
  setCurrentUser: (user: AppUser | null) => void;
  authRequired: boolean;
  ownerSetupRequired: boolean;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  createInitialOwner: (credentials: OwnerCredentials, trustWorkstation: boolean) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  hydrateAuth: () => Promise<void>;

  // App-level indicators
  isOnline: boolean;
  setOnline: (online: boolean) => void;

  // Forced password change for accounts migrated from older installations
  mustChangePassword: boolean;
  setMustChangePassword: (v: boolean) => void;

  // AI chat drawer
  aiChatOpen: boolean;
  aiChatContext: { entityType: string | null; entityId: number | null };
  openAiChat: (entityType?: string | null, entityId?: number | null) => void;
  closeAiChat: () => void;
  toggleAiChat: () => void;

  // Debug console
  debugConsoleOpen: boolean;
  toggleDebugConsole: () => void;

  // AI budget (hosted provider only)
  aiBudget: AIUsageResponse | null;
  aiBudgetLoading: boolean;
  setAiBudget: (budget: AIUsageResponse | null) => void;
  refreshAiBudget: () => Promise<void>;

  // Sidebar
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  hydrateSidebar: () => Promise<void>;
}

export const useAppStore = create<AppState>((set) => ({
  // Auth & user
  currentUser: null,
  authRequired: false,
  ownerSetupRequired: false,
  setCurrentUser: (user) => set({ currentUser: user }),

  login: async (username: string, password: string) => {
    try {
      const user = await userRepo.getByUsername(username);
      if (!user) return { success: false, error: "No account found with that username. Note: your username may differ from your display name." };
      if (!user.is_active) return { success: false, error: "This account has been deactivated" };

      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) return { success: false, error: "Invalid username or password" };

      await registerSession(user.id);

      await userRepo.updateLastLogin(user.id);
      set({
        currentUser: { id: user.id, name: user.display_name, role: user.role },
        mustChangePassword: !!user.must_change_password,
      });
      return { success: true };
    } catch (err) {
      debugLog.system("ERROR", "Login error", { error: String(err) });
      return { success: false, error: "Login failed" };
    }
  },

  createInitialOwner: async (credentials, trustWorkstation) => {
    const validation = validateOwnerCredentials(credentials);
    if (!validation.valid) return { success: false, error: validation.error };
    try {
      const hash = await hashPassword(credentials.password);
      const result = await userRepo.createInitialOwner({
        username: credentials.username.trim(),
        display_name: credentials.displayName.trim(),
        password_hash: hash,
      });
      setTrustedWorkstationUserId(trustWorkstation ? result.lastInsertId : null);
      set({
        currentUser: { id: result.lastInsertId, name: credentials.displayName.trim(), role: "owner" },
        authRequired: false,
        ownerSetupRequired: false,
      });
      try {
        await registerSession(result.lastInsertId);
        await userRepo.updateLastLogin(result.lastInsertId);
      } catch (err) {
        debugLog.system("ERROR", "Initial owner session registration failed", { error: String(err) });
      }
      return { success: true };
    } catch (err) {
      debugLog.system("ERROR", "Initial owner setup failed", { error: String(err) });
      return { success: false, error: err instanceof Error ? err.message : "Owner setup failed" };
    }
  },

  logout: () => {
    endSession().catch((err) => {
      // Log session cleanup failures; stale-session cleanup is the fallback.
      debugLog.system("ERROR", "Session cleanup failed on logout", { error: String(err) });
    });
    setTrustedWorkstationUserId(null);
    // Always show the login screen after logout, even in single-user mode,
    // so the user can switch accounts.
    set({ currentUser: null, authRequired: true });
  },

  hydrateAuth: async () => {
    try {
      const users = await userRepo.getActive();
      if (users.length === 0) {
        set({ authRequired: false, currentUser: null, ownerSetupRequired: true });
        return;
      }

      const trustedUserId = getTrustedWorkstationUserId();
      const trustedUser = trustedUserId !== null
        ? users.find((user) => user.id === trustedUserId)
        : undefined;
      if (trustedUser) {
        await registerSession(trustedUser.id);
        await userRepo.updateLastLogin(trustedUser.id);
        set({
          authRequired: false,
          ownerSetupRequired: false,
          currentUser: { id: trustedUser.id, name: trustedUser.display_name, role: trustedUser.role },
          mustChangePassword: !!trustedUser.must_change_password,
        });
        return;
      }
      set({ authRequired: true, ownerSetupRequired: false, currentUser: null });
    } catch (err) {
      debugLog.system("ERROR", "Failed to hydrate auth", { error: String(err) });
      set({ authRequired: true, ownerSetupRequired: false, currentUser: null });
    }
  },

  // Connectivity
  isOnline: true,
  setOnline: (online) => set({ isOnline: online }),

  // Forced password change for accounts migrated from older installations
  mustChangePassword: false,
  setMustChangePassword: (v: boolean) => set({ mustChangePassword: v }),

  // AI chat drawer
  aiChatOpen: false,
  aiChatContext: { entityType: null, entityId: null },
  openAiChat: (entityType, entityId) =>
    set({ aiChatOpen: true, aiChatContext: { entityType: entityType ?? null, entityId: entityId ?? null } }),
  closeAiChat: () => set({ aiChatOpen: false }),
  toggleAiChat: () => set((s) => ({ aiChatOpen: !s.aiChatOpen })),

  // Debug console
  debugConsoleOpen: false,
  toggleDebugConsole: () => set((s) => ({ debugConsoleOpen: !s.debugConsoleOpen })),

  // AI budget
  aiBudget: null,
  aiBudgetLoading: false,
  setAiBudget: (budget) => set({ aiBudget: budget }),
  refreshAiBudget: async () => {
    set({ aiBudgetLoading: true });
    try {
      const usage = await fetchAIUsage();
      set({ aiBudget: usage, aiBudgetLoading: false });
    } catch (err) {
      debugLog.system("WARN", "Failed to refresh AI budget", { error: String(err) });
      set({ aiBudgetLoading: false });
    }
  },

  // Sidebar
  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => {
    const next = !s.sidebarCollapsed;
    settingsRepo.set("sidebar_collapsed", next ? "true" : "false");
    return { sidebarCollapsed: next };
  }),
  hydrateSidebar: async () => {
    try {
      const val = await settingsRepo.get("sidebar_collapsed");
      if (val === "true") set({ sidebarCollapsed: true });
    } catch (err) {
      debugLog.system("ERROR", "Failed to hydrate sidebar", { error: String(err) });
    }
  },
}));
