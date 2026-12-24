import { BaseDirectory, exists, mkdir, writeFile } from "@tauri-apps/plugin-fs";

/** Keep original filenames in the database, not in filesystem paths. A failed
 * import must not truncate bytes used by a previous design version or logo. */
export async function storeManagedFile(folder: "images" | "designs", file: File) {
  const buffer = await file.arrayBuffer();
  if (!buffer.byteLength) throw new Error("Cannot save an empty shop file.");
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const fileHash = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const extension = file.name.match(/\.[a-z0-9]{1,16}$/i)?.[0] ?? ".bin";
  const filePath = `${folder}/${crypto.randomUUID()}${extension}`;
  const baseDir = BaseDirectory.AppData;
  if (!await exists(folder, { baseDir })) await mkdir(folder, { baseDir, recursive: true });
  await writeFile(filePath, new Uint8Array(buffer), { baseDir, createNew: true, mode: 0o600 });
  return { buffer, fileHash, filePath };
}
