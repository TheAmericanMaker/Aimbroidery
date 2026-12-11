import type { SkillDefinition, WriteActionPayload } from "./types";
import {
  exists,
  mkdir,
  writeFile,
  readFile,
  readDir,
  BaseDirectory,
} from "@tauri-apps/plugin-fs";
import { appDataDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DOCS_DIR = "documents";

/** File types the AI is allowed to create */
const ALLOWED_EXTENSIONS = new Set(["md", "txt", "csv", "pdf"]);

/** Max content length (safety guard) — 512 KB of text */
const MAX_CONTENT_LENGTH = 512 * 1024;

// ---------------------------------------------------------------------------
// Helpers (shared by both skills)
// ---------------------------------------------------------------------------

/** Sanitize a filename: strip path separators and null bytes */
function sanitizeFilename(raw: string): string {
  return raw.replace(/[/\\:\0]/g, "").trim();
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/** Ensure the documents folder exists under AppData, return its absolute path */
async function ensureDocsDir(): Promise<string> {
  const dirExists = await exists(DOCS_DIR, { baseDir: BaseDirectory.AppData });
  if (!dirExists) {
    await mkdir(DOCS_DIR, { baseDir: BaseDirectory.AppData, recursive: true });
  }
  return await join(await appDataDir(), DOCS_DIR);
}

/**
 * Open the shop documents folder (or a specific file inside it) in the
 * system file explorer (Windows Explorer / Finder / Nautilus).
 */
export async function openDocumentsFolder(filename?: string): Promise<void> {
  const docsPath = await ensureDocsDir();
  if (filename) {
    const filePath = await join(docsPath, sanitizeFilename(filename));
    const fileExists = await exists(`${DOCS_DIR}/${sanitizeFilename(filename)}`, {
      baseDir: BaseDirectory.AppData,
    });
    if (fileExists) {
      await revealItemInDir(filePath);
      return;
    }
  }
  // Reveal the folder itself by pointing at the directory
  await revealItemInDir(docsPath);
}

// ---------------------------------------------------------------------------
// Read-only skill: list, read, and open files
// ---------------------------------------------------------------------------

export const browseFiles: SkillDefinition = {
  name: "browse_files",
  description:
    "List, read, or open files in the shop documents folder. " +
    "Use action 'list' to see all documents and the folder path, " +
    "'read' to view a specific file's contents, or " +
    "'open' to open the folder (or a specific file) in the system file explorer.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description:
          "What to do: list all files, read a specific file, or open the folder in file explorer",
        enum: ["list", "read", "open"],
      },
      filename: {
        type: "string",
        description:
          "Name of the file to read or reveal (e.g. 'thread-notes.md'). " +
          "Required for read, optional for open (omit to open the folder).",
      },
    },
    required: ["action"],
  },
  requiresDbAccess: false,

  async execute(params) {
    const action = String(params.action ?? "list");

    if (action === "list") {
      const docsPath = await ensureDocsDir();
      const entries = await readDir(DOCS_DIR, {
        baseDir: BaseDirectory.AppData,
      });
      if (entries.length === 0) {
        return `The shop documents folder is empty. No files yet.\n\nFolder location: ${docsPath}`;
      }
      const lines = [`Shop Documents (${entries.length} file(s)):`];
      for (const entry of entries) {
        if (entry.name) {
          lines.push(`  - ${entry.name}`);
        }
      }
      lines.push(`\nFolder location: ${docsPath}`);
      return lines.join("\n");
    }

    if (action === "read") {
      const rawName = String(params.filename ?? "");
      const filename = sanitizeFilename(rawName);
      if (!filename) {
        return "Error: Please provide a filename to read.";
      }
      await ensureDocsDir();
      const filePath = `${DOCS_DIR}/${filename}`;
      const fileExists = await exists(filePath, {
        baseDir: BaseDirectory.AppData,
      });
      if (!fileExists) {
        return `Error: File "${filename}" not found in shop documents.`;
      }
      const bytes = await readFile(filePath, {
        baseDir: BaseDirectory.AppData,
      });
      const text = new TextDecoder().decode(bytes);
      if (text.length > 10_000) {
        return `Contents of ${filename} (first 10,000 chars):\n\n${text.slice(0, 10_000)}\n\n... (truncated, ${text.length} total chars)`;
      }
      return `Contents of ${filename}:\n\n${text}`;
    }

    if (action === "open") {
      const filename = params.filename
        ? sanitizeFilename(String(params.filename))
        : undefined;
      try {
        await openDocumentsFolder(filename);
        if (filename) {
          return `Opened file explorer and highlighted "${filename}".`;
        }
        return "Opened the shop documents folder in your file explorer.";
      } catch (err: any) {
        return `Error opening folder: ${err?.message || "Unknown error"}`;
      }
    }

    return `Unknown action "${action}". Use list, read, or open.`;
  },
};

// ---------------------------------------------------------------------------
// Write skill: create files (with confirmation)
// ---------------------------------------------------------------------------

export const createFile: SkillDefinition = {
  name: "create_file",
  description:
    "Create a new file in the shop documents folder. " +
    "Supports .md, .txt, .csv, and .pdf files. " +
    "The file will be previewed for user confirmation before being saved.",
  parameters: {
    type: "object",
    properties: {
      filename: {
        type: "string",
        description:
          "Name of the file to create (e.g. 'thread-notes.md', 'price-list.csv')",
      },
      content: {
        type: "string",
        description: "The text content to write into the file",
      },
    },
    required: ["filename", "content"],
  },
  requiresDbAccess: false,
  requiresConfirmation: true,

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const rawName = String(params.filename ?? "");
    const filename = sanitizeFilename(rawName);
    if (!filename) {
      throw new Error("A filename is required to create a file.");
    }

    const ext = getExtension(filename);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(
        `File type ".${ext}" is not allowed. Supported types: ${[...ALLOWED_EXTENSIONS].map((e) => "." + e).join(", ")}`
      );
    }

    const content = String(params.content ?? "");
    if (!content.trim()) {
      throw new Error("File content cannot be empty.");
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      throw new Error(
        `Content is too large (${content.length} chars). Maximum is ${MAX_CONTENT_LENGTH} characters.`
      );
    }

    const docsPath = await ensureDocsDir();

    // Auto-increment filename if it already exists (e.g. "notes.md" → "notes (2).md")
    const baseName = filename.slice(0, filename.length - ext.length - 1); // strip ".ext"
    let finalName = filename;
    let counter = 1;
    while (await exists(`${DOCS_DIR}/${finalName}`, { baseDir: BaseDirectory.AppData })) {
      counter++;
      finalName = `${baseName} (${counter}).${ext}`;
    }

    const displayFields: { label: string; value: string }[] = [
      { label: "Filename", value: finalName },
      { label: "Location", value: docsPath },
      { label: "Type", value: `.${ext}` },
      { label: "Size", value: `${content.length} characters` },
      {
        label: "Preview",
        value:
          content.length > 200
            ? content.slice(0, 200) + "..."
            : content,
      },
    ];

    return {
      skillName: "create_file",
      actionType: "create_file",
      summary: `Create file "${finalName}" in shop documents`,
      details: { filename: finalName, content, ext },
      displayFields,
    };
  },

  async executeConfirmed(payload) {
    const { filename, content } = payload.details as {
      filename: string;
      content: string;
    };

    const docsPath = await ensureDocsDir();
    const filePath = `${DOCS_DIR}/${filename}`;
    const encoder = new TextEncoder();
    await writeFile(filePath, encoder.encode(content), {
      baseDir: BaseDirectory.AppData,
    });

    const fullPath = await join(docsPath, filename);
    return `File "${filename}" saved to shop documents.\nLocation: ${fullPath}`;
  },
};
