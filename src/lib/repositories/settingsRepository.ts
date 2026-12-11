import { query, execute } from "../database";

export async function getAll(): Promise<Record<string, string>> {
  const rows = await query<{ key: string; value: string }>(
    `SELECT * FROM settings`
  );
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function get(key: string): Promise<string | null> {
  const rows = await query<{ value: string }>(
    `SELECT value FROM settings WHERE key = $1`,
    [key]
  );
  return rows[0]?.value ?? null;
}

export async function getMultiple(keys: string[]): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(",");
  const rows = await query<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN (${placeholders})`,
    keys
  );
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function set(key: string, value: string): Promise<void> {
  await execute(
    `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2`,
    [key, value]
  );
}

export async function setMultiple(entries: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(entries)) {
    await set(key, value);
  }
}
