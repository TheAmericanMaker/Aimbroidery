import { mkdir, writeFile, BaseDirectory, exists } from "@tauri-apps/plugin-fs";
import { convertFileSrc } from "@tauri-apps/api/core";
import { appDataDir } from "@tauri-apps/api/path";
import { query, execute } from "./database";

export interface ImageRecord {
  id: number;
  entity_type: string;
  entity_id: number;
  file_name: string;
  file_path: string;
  file_hash: string | null;
  is_primary: number;
  sort_order: number;
  created_at: string;
}

let cachedAppDataDir: string | null = null;

async function getAppDataPath(): Promise<string> {
  if (!cachedAppDataDir) {
    cachedAppDataDir = await appDataDir();
  }
  return cachedAppDataDir;
}

export async function saveImage(
  entityType: string,
  entityId: number,
  file: File,
  isPrimary = false
): Promise<number> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const fileHash = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");

  const storagePath = "images";
  const fileName = `${fileHash.slice(0, 8)}_${file.name}`;
  const filePath = `${storagePath}/${fileName}`;

  try {
    const dirExists = await exists(storagePath, { baseDir: BaseDirectory.AppData });
    if (!dirExists) {
      await mkdir(storagePath, { baseDir: BaseDirectory.AppData, recursive: true });
    }
    await writeFile(filePath, new Uint8Array(buffer), { baseDir: BaseDirectory.AppData });
  } catch (err) {
    console.error("Failed to write image to disk:", err);
  }

  // If marking as primary, unset other primaries for this entity
  if (isPrimary) {
    await execute(
      "UPDATE images SET is_primary = 0 WHERE entity_type = $1 AND entity_id = $2",
      [entityType, entityId]
    );
  }

  const result = await execute(
    `INSERT INTO images (entity_type, entity_id, file_name, file_path, file_hash, is_primary)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entityType, entityId, file.name, filePath, fileHash, isPrimary ? 1 : 0]
  );
  return result.lastInsertId;
}

export async function getImageSrc(filePath: string): Promise<string> {
  try {
    const base = await getAppDataPath();
    // Normalize to forward slashes and strip any trailing/leading extra separators
    const normalizedBase = base.replace(/\\/g, "/").replace(/\/+$/, "");
    const normalizedFile = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const fullPath = `${normalizedBase}/${normalizedFile}`;
    return convertFileSrc(fullPath);
  } catch {
    return "";
  }
}

export async function getEntityImages(
  entityType: string,
  entityId: number
): Promise<ImageRecord[]> {
  return query<ImageRecord>(
    "SELECT * FROM images WHERE entity_type = $1 AND entity_id = $2 ORDER BY is_primary DESC, sort_order ASC, created_at ASC",
    [entityType, entityId]
  );
}

export async function getPrimaryImage(
  entityType: string,
  entityId: number
): Promise<ImageRecord | null> {
  const rows = await query<ImageRecord>(
    "SELECT * FROM images WHERE entity_type = $1 AND entity_id = $2 ORDER BY is_primary DESC, sort_order ASC LIMIT 1",
    [entityType, entityId]
  );
  return rows[0] || null;
}

export async function deleteImage(imageId: number): Promise<void> {
  await execute("DELETE FROM images WHERE id = $1", [imageId]);
}

export async function setImagePrimary(imageId: number, entityType: string, entityId: number): Promise<void> {
  await execute(
    "UPDATE images SET is_primary = 0 WHERE entity_type = $1 AND entity_id = $2",
    [entityType, entityId]
  );
  await execute("UPDATE images SET is_primary = 1 WHERE id = $1", [imageId]);
}

export async function saveLogoFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const fileHash = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");

  const storagePath = "images";
  const fileName = `${fileHash.slice(0, 8)}_${file.name}`;
  const filePath = `${storagePath}/${fileName}`;

  try {
    const dirExists = await exists(storagePath, { baseDir: BaseDirectory.AppData });
    if (!dirExists) {
      await mkdir(storagePath, { baseDir: BaseDirectory.AppData, recursive: true });
    }
    await writeFile(filePath, new Uint8Array(buffer), { baseDir: BaseDirectory.AppData });
  } catch (err) {
    console.error("Failed to write logo to disk:", err);
    throw err;
  }

  return filePath;
}

export async function getDesignThumbnailMap(
  designIds: number[]
): Promise<Record<number, string>> {
  if (designIds.length === 0) return {};

  const placeholders = designIds.map((_, i) => `$${i + 1}`).join(",");
  const rows = await query<{ entity_id: number; file_path: string }>(
    `SELECT entity_id, file_path FROM images
     WHERE entity_type = 'design' AND entity_id IN (${placeholders})
     ORDER BY is_primary DESC, sort_order ASC`,
    designIds
  );

  const map: Record<number, string> = {};
  for (const row of rows) {
    if (!map[row.entity_id]) {
      map[row.entity_id] = row.file_path;
    }
  }

  // Resolve file paths to displayable URLs
  const result: Record<number, string> = {};
  for (const [id, path] of Object.entries(map)) {
    result[Number(id)] = await getImageSrc(path);
  }
  return result;
}
