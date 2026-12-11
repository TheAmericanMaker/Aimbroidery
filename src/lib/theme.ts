import { query, execute } from "./database";

export type Theme = "light" | "dark" | "system";

let currentTheme: Theme = "dark";
let mediaQueryCleanup: (() => void) | null = null;

function applyDarkClass(isDark: boolean) {
  if (isDark) {
    document.documentElement.classList.add("dark");
  } else {
    document.documentElement.classList.remove("dark");
  }
}

// Apply the intended default immediately so first paint matches a fresh install.
if (typeof document !== "undefined") {
  applyDarkClass(true);
}

function applyTheme(theme: Theme) {
  currentTheme = theme;

  // Clean up any previous system listener
  if (mediaQueryCleanup) {
    mediaQueryCleanup();
    mediaQueryCleanup = null;
  }

  if (theme === "dark") {
    applyDarkClass(true);
  } else if (theme === "light") {
    applyDarkClass(false);
  } else {
    // system
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    applyDarkClass(mq.matches);
    const handler = (e: MediaQueryListEvent) => applyDarkClass(e.matches);
    mq.addEventListener("change", handler);
    mediaQueryCleanup = () => mq.removeEventListener("change", handler);
  }
}

export async function initializeTheme(): Promise<void> {
  try {
    const rows = await query<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'theme'"
    );
    const stored = rows[0]?.value as Theme;
    if (stored === "light" || stored === "dark" || stored === "system") {
      applyTheme(stored);
    } else {
      applyTheme("dark");
    }
  } catch {
    applyTheme("dark");
  }
}

export async function setTheme(theme: Theme): Promise<void> {
  applyTheme(theme);
  await execute(
    "INSERT INTO settings (key, value) VALUES ('theme', $1) ON CONFLICT(key) DO UPDATE SET value = $1",
    [theme]
  );
}

export function getCurrentTheme(): Theme {
  return currentTheme;
}
