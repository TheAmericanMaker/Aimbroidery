import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userRepo: {
    getByUsername: vi.fn(),
    getActive: vi.fn(),
    updateLastLogin: vi.fn(),
    createInitialOwner: vi.fn(),
  },
  settingsRepo: {
    get: vi.fn(),
    set: vi.fn(),
  },
  getTrustedWorkstationUserId: vi.fn(),
  setTrustedWorkstationUserId: vi.fn(),
  hashPassword: vi.fn(),
  validateOwnerCredentials: vi.fn(),
  verifyPassword: vi.fn(),
  registerSession: vi.fn(),
  endSession: vi.fn(),
}));

vi.mock("./repositories", () => ({
  userRepo: mocks.userRepo,
  settingsRepo: mocks.settingsRepo,
}));

vi.mock("./auth", () => ({
  getTrustedWorkstationUserId: mocks.getTrustedWorkstationUserId,
  setTrustedWorkstationUserId: mocks.setTrustedWorkstationUserId,
  hashPassword: mocks.hashPassword,
  validateOwnerCredentials: mocks.validateOwnerCredentials,
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("./workstationSession", () => ({
  registerSession: mocks.registerSession,
  endSession: mocks.endSession,
}));

vi.mock("./debugLogger", () => ({
  debugLog: { system: vi.fn() },
}));

vi.mock("./ai/budgetSync", () => ({
  fetchAIUsage: vi.fn(),
}));

import { useAppStore } from "./store";

const activeOwner = {
  id: 7,
  username: "owner",
  display_name: "Shop Owner",
  password_hash: "hash",
  password_hint: null,
  must_change_password: 0,
  role: "owner" as const,
  is_active: 1,
  last_login: null,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

function resetAuthState() {
  useAppStore.setState({
    currentUser: null,
    authRequired: false,
    ownerSetupRequired: false,
    mustChangePassword: false,
  });
}

describe("auth store transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAuthState();
    mocks.getTrustedWorkstationUserId.mockReturnValue(null);
    mocks.registerSession.mockResolvedValue(undefined);
    mocks.endSession.mockResolvedValue(undefined);
    mocks.userRepo.updateLastLogin.mockResolvedValue(undefined);
    mocks.validateOwnerCredentials.mockReturnValue({ valid: true });
    mocks.hashPassword.mockResolvedValue("hash");
  });

  it("requires first-run owner setup when no active users exist", async () => {
    mocks.userRepo.getActive.mockResolvedValue([]);

    await useAppStore.getState().hydrateAuth();

    expect(useAppStore.getState()).toMatchObject({
      currentUser: null,
      authRequired: false,
      ownerSetupRequired: true,
    });
  });

  it("auto-signs in only the locally trusted active user", async () => {
    mocks.userRepo.getActive.mockResolvedValue([activeOwner]);
    mocks.getTrustedWorkstationUserId.mockReturnValue(activeOwner.id);

    await useAppStore.getState().hydrateAuth();

    expect(mocks.registerSession).toHaveBeenCalledWith(activeOwner.id);
    expect(useAppStore.getState()).toMatchObject({
      currentUser: { id: 7, name: "Shop Owner", role: "owner" },
      authRequired: false,
      ownerSetupRequired: false,
    });
  });

  it("requires login when the trusted user ID is stale", async () => {
    mocks.userRepo.getActive.mockResolvedValue([activeOwner]);
    mocks.getTrustedWorkstationUserId.mockReturnValue(99);

    await useAppStore.getState().hydrateAuth();

    expect(mocks.registerSession).not.toHaveBeenCalled();
    expect(useAppStore.getState()).toMatchObject({
      currentUser: null,
      authRequired: true,
      ownerSetupRequired: false,
    });
  });

  it("fails closed when auth hydration cannot read users", async () => {
    mocks.userRepo.getActive.mockRejectedValue(new Error("database unavailable"));

    await useAppStore.getState().hydrateAuth();

    expect(useAppStore.getState()).toMatchObject({
      currentUser: null,
      authRequired: true,
      ownerSetupRequired: false,
    });
  });

  it("clears workstation trust immediately on logout", () => {
    useAppStore.setState({ currentUser: { id: 7, name: "Shop Owner", role: "owner" } });

    useAppStore.getState().logout();

    expect(mocks.setTrustedWorkstationUserId).toHaveBeenCalledWith(null);
    expect(useAppStore.getState()).toMatchObject({ currentUser: null, authRequired: true });
  });

  it("completes owner setup even when session bookkeeping fails", async () => {
    mocks.userRepo.createInitialOwner.mockResolvedValue({ lastInsertId: 7 });
    mocks.registerSession.mockRejectedValue(new Error("session unavailable"));

    const result = await useAppStore.getState().createInitialOwner({
      username: "owner",
      displayName: "Shop Owner",
      password: "a-secure-password",
      confirmPassword: "a-secure-password",
    }, true);

    expect(result).toEqual({ success: true });
    expect(mocks.setTrustedWorkstationUserId).toHaveBeenCalledWith(7);
    expect(useAppStore.getState()).toMatchObject({
      currentUser: { id: 7, name: "Shop Owner", role: "owner" },
      ownerSetupRequired: false,
    });
  });
});
