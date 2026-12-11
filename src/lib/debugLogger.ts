/**
 * Centralized debug logging infrastructure for Aimbroidery.
 *
 * Provides categorized, leveled logging with a circular in-memory buffer,
 * real-time pub/sub for the Debug Console UI, and JSON export for analysis.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export type LogCategory =
  | "AI"
  | "CUSTOMER_FINDER"
  | "SKILL"
  | "API"
  | "SYSTEM";

export interface LogEntry {
  id: number;
  timestamp: Date;
  level: LogLevel;
  category: LogCategory;
  message: string;
  metadata?: Record<string, unknown>;
}

type LogSubscriber = (entry: LogEntry) => void;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MAX_ENTRIES = 1000;

// ---------------------------------------------------------------------------
// Logger singleton
// ---------------------------------------------------------------------------

class DebugLogger {
  private entries: LogEntry[] = [];
  private nextId = 1;
  private subscribers = new Set<LogSubscriber>();

  // ---- Core API -----------------------------------------------------------

  /** Add a log entry. */
  log(
    level: LogLevel,
    category: LogCategory,
    message: string,
    metadata?: Record<string, unknown>
  ): void {
    const entry: LogEntry = {
      id: this.nextId++,
      timestamp: new Date(),
      level,
      category,
      message,
      metadata,
    };

    this.entries.push(entry);

    // Circular buffer – drop oldest when limit exceeded
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES);
    }

    // Notify subscribers
    for (const sub of this.subscribers) {
      try {
        sub(entry);
      } catch {
        // Never let a bad subscriber break logging
      }
    }
  }

  // ---- Convenience: by category -------------------------------------------

  ai(level: LogLevel, message: string, metadata?: Record<string, unknown>) {
    this.log(level, "AI", message, metadata);
  }

  customerFinder(
    level: LogLevel,
    message: string,
    metadata?: Record<string, unknown>
  ) {
    this.log(level, "CUSTOMER_FINDER", message, metadata);
  }

  skill(
    level: LogLevel,
    message: string,
    metadata?: Record<string, unknown>
  ) {
    this.log(level, "SKILL", message, metadata);
  }

  api(level: LogLevel, message: string, metadata?: Record<string, unknown>) {
    this.log(level, "API", message, metadata);
  }

  system(
    level: LogLevel,
    message: string,
    metadata?: Record<string, unknown>
  ) {
    this.log(level, "SYSTEM", message, metadata);
  }

  // ---- Subscriptions ------------------------------------------------------

  /** Subscribe to new log entries. Returns an unsubscribe function. */
  subscribe(callback: LogSubscriber): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  // ---- Query / export -----------------------------------------------------

  /** Return all current log entries (snapshot). */
  getEntries(): LogEntry[] {
    return [...this.entries];
  }

  /** Export logs as a JSON string for download / analysis. */
  exportLogs(): string {
    return JSON.stringify(
      this.entries.map((e) => ({
        ...e,
        timestamp: e.timestamp.toISOString(),
      })),
      null,
      2
    );
  }

  /** Clear all log entries. */
  clearLogs(): void {
    this.entries = [];
  }
}

// Singleton instance
export const debugLog = new DebugLogger();
