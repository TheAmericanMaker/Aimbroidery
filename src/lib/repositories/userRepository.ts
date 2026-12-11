import { query, execute } from "../database";
import type { UserRole } from "../permissions";

export interface User {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  password_hint: string | null;
  must_change_password: number;
  role: UserRole;
  is_active: number;
  last_login: string | null;
  created_at: string;
  updated_at: string;
}

export interface NewUser {
  username: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  password_hint?: string;
}

const INITIAL_OWNER_CLAIM_KEY = "initial_owner_setup_claim";
const INITIAL_OWNER_CLAIM_STALE_MS = 5 * 60 * 1000;

export async function getAll(): Promise<User[]> {
  return query<User>("SELECT * FROM users ORDER BY role, display_name");
}

export async function getActive(): Promise<User[]> {
  return query<User>("SELECT * FROM users WHERE is_active = 1 ORDER BY role, display_name");
}

export async function getById(id: number): Promise<User | null> {
  const rows = await query<User>("SELECT * FROM users WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function getByUsername(username: string): Promise<User | null> {
  const rows = await query<User>("SELECT * FROM users WHERE username = $1", [username]);
  return rows[0] ?? null;
}

export async function create(data: NewUser): Promise<{ lastInsertId: number }> {
  return execute(
    "INSERT INTO users (username, display_name, password_hash, role, password_hint) VALUES ($1, $2, $3, $4, $5)",
    [data.username, data.display_name, data.password_hash, data.role, data.password_hint ?? null]
  );
}

export async function update(
  id: number,
  data: { username?: string; display_name?: string; role?: UserRole; password_hash?: string; password_hint?: string },
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (data.username !== undefined) { sets.push(`username = $${idx++}`); params.push(data.username); }
  if (data.display_name !== undefined) { sets.push(`display_name = $${idx++}`); params.push(data.display_name); }
  if (data.role !== undefined) { sets.push(`role = $${idx++}`); params.push(data.role); }
  if (data.password_hash !== undefined) { sets.push(`password_hash = $${idx++}`); params.push(data.password_hash); }
  if (data.password_hint !== undefined) { sets.push(`password_hint = $${idx++}`); params.push(data.password_hint); }

  if (sets.length === 0) return;
  sets.push(`updated_at = datetime('now')`);
  params.push(id);

  await execute(`UPDATE users SET ${sets.join(", ")} WHERE id = $${idx}`, params);
}

export async function deactivate(id: number): Promise<void> {
  await execute("UPDATE users SET is_active = 0, updated_at = datetime('now') WHERE id = $1", [id]);
}

export async function activate(id: number): Promise<void> {
  await execute("UPDATE users SET is_active = 1, updated_at = datetime('now') WHERE id = $1", [id]);
}

export async function updateLastLogin(id: number): Promise<void> {
  await execute("UPDATE users SET last_login = datetime('now') WHERE id = $1", [id]);
}

export async function count(): Promise<number> {
  const rows = await query<{ cnt: number }>("SELECT COUNT(*) as cnt FROM users");
  return rows[0]?.cnt ?? 0;
}

export async function createInitialOwner(data: Omit<NewUser, "role">): Promise<{ lastInsertId: number }> {
  const existing = await count();
  if (existing > 0) throw new Error("Initial owner setup is only available when no users exist.");

  const claimValue = String(Date.now());
  let claim = await execute(
    "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
    [INITIAL_OWNER_CLAIM_KEY, claimValue],
  );

  if (claim.rowsAffected !== 1) {
    const rows = await query<{ value: string }>(
      "SELECT value FROM settings WHERE key = $1",
      [INITIAL_OWNER_CLAIM_KEY],
    );
    const priorValue = rows[0]?.value;
    const priorTimestamp = Number(priorValue);
    const isStale = Number.isFinite(priorTimestamp)
      && Date.now() - priorTimestamp > INITIAL_OWNER_CLAIM_STALE_MS;
    if (isStale) {
      claim = await execute(
        "UPDATE settings SET value = $1 WHERE key = $2 AND value = $3",
        [claimValue, INITIAL_OWNER_CLAIM_KEY, priorValue],
      );
    }
  }

  if (claim.rowsAffected !== 1) {
    throw new Error("Initial owner setup is already in progress or complete.");
  }

  try {
    return await create({
      ...data,
      role: "owner",
    });
  } catch (error) {
    await execute(
      "DELETE FROM settings WHERE key = $1 AND value = $2",
      [INITIAL_OWNER_CLAIM_KEY, claimValue],
    );
    throw error;
  }
}

/** Clear the must_change_password flag after the user sets a new password. */
export async function clearMustChangePassword(id: number): Promise<void> {
  await execute(
    "UPDATE users SET must_change_password = 0, updated_at = datetime('now') WHERE id = $1",
    [id]
  );
}

export async function getPasswordHint(username: string): Promise<string | null> {
  const rows = await query<{ password_hint: string | null }>(
    "SELECT password_hint FROM users WHERE username = $1 AND is_active = 1",
    [username],
  );
  return rows[0]?.password_hint ?? null;
}
