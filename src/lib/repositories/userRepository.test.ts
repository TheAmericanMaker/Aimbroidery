import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  query: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("../database", () => database);

import { createInitialOwner } from "./userRepository";

const owner = {
  username: "owner",
  display_name: "Shop Owner",
  password_hash: "bcrypt-hash",
};

describe("createInitialOwner", () => {
  beforeEach(() => {
    database.query.mockReset();
    database.execute.mockReset();
    database.query.mockResolvedValue([{ cnt: 0 }]);
  });

  it("claims initial-owner setup atomically before creating the owner", async () => {
    database.execute
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 0 })
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 7 });

    await expect(createInitialOwner(owner)).resolves.toEqual({ rowsAffected: 1, lastInsertId: 7 });
    expect(database.execute.mock.calls[0][0]).toMatch(/INSERT OR IGNORE INTO settings/);
    expect(database.execute.mock.calls[1][0]).toMatch(/INSERT INTO users/);
  });

  it("rejects a concurrent setup attempt that did not acquire the claim", async () => {
    database.execute.mockResolvedValueOnce({ rowsAffected: 0, lastInsertId: 0 });

    await expect(createInitialOwner(owner)).rejects.toThrow("Initial owner setup is already in progress or complete.");
    expect(database.execute).toHaveBeenCalledTimes(1);
  });

  it("recovers a stale setup claim without allowing concurrent takeover", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    database.query
      .mockResolvedValueOnce([{ cnt: 0 }])
      .mockResolvedValueOnce([{ value: "600000" }]);
    database.execute
      .mockResolvedValueOnce({ rowsAffected: 0, lastInsertId: 0 })
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 0 })
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 7 });

    await expect(createInitialOwner(owner)).resolves.toEqual({ rowsAffected: 1, lastInsertId: 7 });
    expect(database.execute.mock.calls[1][0]).toMatch(/UPDATE settings SET value/);
    vi.restoreAllMocks();
  });

  it("releases the setup claim when owner creation fails", async () => {
    database.execute
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 0 })
      .mockRejectedValueOnce(new Error("insert failed"))
      .mockResolvedValueOnce({ rowsAffected: 1, lastInsertId: 0 });

    await expect(createInitialOwner(owner)).rejects.toThrow("insert failed");
    expect(database.execute.mock.calls[2][0]).toMatch(/DELETE FROM settings/);
  });
});
