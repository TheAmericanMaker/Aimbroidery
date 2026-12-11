/**
 * Workstation session management for PostgreSQL presence tracking.
 *
 * When running in multi-workstation (PostgreSQL) mode, each client registers
 * a session and sends periodic heartbeats.
 *
 * Sessions are considered stale after 2 minutes without a heartbeat.
 */

import { query, execute, getActiveBackend } from "./database";

const HEARTBEAT_INTERVAL_MS = 30_000; // 30 seconds
const STALE_THRESHOLD_MINUTES = 2;

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let currentSessionToken: string | null = null;

function generateToken(): string {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function getWorkstationName(): string {
  // Use a combination of hostname-like info available in the browser
  return `workstation-${navigator.userAgent.slice(0, 20).replace(/\W/g, "")}-${Date.now().toString(36)}`;
}

export interface ActiveSession {
  id: number;
  user_id: number;
  workstation_name: string;
  started_at: string;
  last_heartbeat: string;
}

/**
 * Get all active sessions (heartbeat within the stale threshold).
 */
export async function getActiveSessions(): Promise<ActiveSession[]> {
  if (getActiveBackend() === "sqlite") return []; // Single-user mode, no tracking

  // For PostgreSQL: use interval syntax
  return query<ActiveSession>(
    `SELECT id, user_id, workstation_name, started_at, last_heartbeat
     FROM workstation_sessions
     WHERE ended_at IS NULL
       AND last_heartbeat > CURRENT_TIMESTAMP - INTERVAL '${STALE_THRESHOLD_MINUTES} minutes'
     ORDER BY started_at`
  );
}

/**
 * Register a new workstation session and start its heartbeat.
 */
export async function registerSession(
  userId: number,
): Promise<void> {
  if (getActiveBackend() === "sqlite") {
    return;
  }

  // Clean up stale sessions first
  await execute(
    `UPDATE workstation_sessions SET ended_at = CURRENT_TIMESTAMP
     WHERE ended_at IS NULL
       AND last_heartbeat < CURRENT_TIMESTAMP - INTERVAL '${STALE_THRESHOLD_MINUTES} minutes'`
  );

  const token = generateToken();
  const name = getWorkstationName();
  await execute(
    `INSERT INTO workstation_sessions (user_id, workstation_name, session_token)
     VALUES ($1, $2, $3)`,
    [userId, name, token],
  );

  currentSessionToken = token;

  // Start heartbeat
  startHeartbeat();
}

/**
 * End the current workstation session.
 */
export async function endSession(): Promise<void> {
  if (!currentSessionToken) return;

  stopHeartbeat();

  try {
    await execute(
      `UPDATE workstation_sessions SET ended_at = CURRENT_TIMESTAMP WHERE session_token = $1`,
      [currentSessionToken],
    );
  } catch {
    // Best effort — session will be cleaned up by stale detection
  }

  currentSessionToken = null;
}

function startHeartbeat(): void {
  stopHeartbeat();
  heartbeatTimer = setInterval(async () => {
    if (!currentSessionToken) return;
    try {
      await execute(
        `UPDATE workstation_sessions SET last_heartbeat = CURRENT_TIMESTAMP WHERE session_token = $1`,
        [currentSessionToken],
      );
    } catch {
      // Silent failure — stale detection will handle cleanup
    }
  }, HEARTBEAT_INTERVAL_MS);
}

function stopHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}
