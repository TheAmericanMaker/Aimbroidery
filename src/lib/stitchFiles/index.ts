/**
 * Unified stitch file parsing and preview generation.
 * Supports DST, PES, JEF, and EXP formats.
 */
export type { Stitch, StitchFile, StitchFileMetadata, StitchFormat } from "./types";
export { SUPPORTED_FORMATS, FORMAT_EXTENSIONS, computeMetadata } from "./types";

import type { StitchFile, StitchFormat } from "./types";
import { FORMAT_EXTENSIONS } from "./types";
import { parseDST } from "./parseDST";
import { parsePES } from "./parsePES";
import { parseJEF } from "./parseJEF";
import { parseEXP } from "./parseEXP";

/**
 * Detect stitch file format from binary header bytes.
 * Falls back to file extension if header is ambiguous.
 */
export function detectFormat(
  buffer: ArrayBuffer,
  fileName?: string
): StitchFormat | null {
  const data = new Uint8Array(buffer);

  // PES: starts with "#PES"
  if (
    data.length >= 4 &&
    data[0] === 0x23 &&
    data[1] === 0x50 &&
    data[2] === 0x45 &&
    data[3] === 0x53
  ) {
    return "PES";
  }

  // JEF: first 4 bytes are the stitch data offset (LE int32), typically 116+.
  // Also bytes 4–7 are usually a flags/version field with known patterns.
  // We verify by checking the offset is reasonable and within bounds.
  if (data.length >= 116) {
    const view = new DataView(buffer);
    const offset = view.getInt32(0, true);
    // JEF offset is typically 116 + (colorCount * 4), and colorCount is at bytes 24-27
    if (offset >= 116 && offset < data.length) {
      const colorCount = view.getInt32(24, true);
      const expectedOffset = 116 + colorCount * 4;
      if (
        colorCount >= 0 &&
        colorCount < 200 &&
        Math.abs(offset - expectedOffset) < 8
      ) {
        return "JEF";
      }
    }
  }

  // DST: 512-byte header, starts with "LA:" label field
  if (
    data.length > 512 &&
    data[0] === 0x4c && // 'L'
    data[1] === 0x41 && // 'A'
    data[2] === 0x3a // ':'
  ) {
    return "DST";
  }

  // Fall back to file extension
  if (fileName) {
    const ext = fileName
      .slice(fileName.lastIndexOf("."))
      .toLowerCase();
    if (ext in FORMAT_EXTENSIONS) {
      return FORMAT_EXTENSIONS[ext];
    }
  }

  return null;
}

/**
 * Parse a stitch file buffer into a StitchFile.
 * Auto-detects format from header bytes, with fileName as fallback.
 */
export function parseStitchFile(
  buffer: ArrayBuffer,
  fileName?: string,
  formatHint?: string
): StitchFile {
  let format: StitchFormat | null = null;

  // Use hint first if provided
  if (formatHint) {
    const upper = formatHint.toUpperCase();
    if (upper === "DST" || upper === "PES" || upper === "JEF" || upper === "EXP") {
      format = upper;
    }
  }

  // Try auto-detection
  if (!format) {
    format = detectFormat(buffer, fileName);
  }

  if (!format) {
    throw new Error(
      `Unsupported stitch file format${fileName ? `: ${fileName}` : ""}`
    );
  }

  switch (format) {
    case "DST":
      return parseDST(buffer);
    case "PES":
      return parsePES(buffer);
    case "JEF":
      return parseJEF(buffer);
    case "EXP":
      return parseEXP(buffer);
  }
}

/**
 * Check if a file format supports preview rendering.
 */
export function supportsPreview(format: string): boolean {
  const upper = format.toUpperCase();
  return upper === "DST" || upper === "PES" || upper === "JEF" || upper === "EXP";
}

/**
 * Generate an SVG preview from a stitch file buffer.
 * Returns a data URI string or null on failure.
 */
export function generateStitchPreview(
  buffer: ArrayBuffer,
  format: string,
  width = 200,
  height = 200,
  fileName?: string
): string | null {
  try {
    const file = parseStitchFile(buffer, fileName, format);
    if (file.stitches.length < 2) return null;
    const svg = stitchesToSVG(file.stitches, width, height);
    return `data:image/svg+xml;base64,${btoa(svg)}`;
  } catch {
    return null;
  }
}

/**
 * Parse a stitch file and extract metadata.
 * Returns null on failure.
 */
export function extractMetadata(
  buffer: ArrayBuffer,
  format: string,
  fileName?: string
): {
  stitchCount: number;
  widthInches: number;
  heightInches: number;
  colorChanges: number;
} | null {
  try {
    const file = parseStitchFile(buffer, fileName, format);
    return {
      stitchCount: file.metadata.stitchCount,
      widthInches: file.metadata.widthInches,
      heightInches: file.metadata.heightInches,
      colorChanges: file.metadata.colorChanges,
    };
  } catch {
    return null;
  }
}

// --- SVG Renderer (shared across all formats) ---

const STITCH_COLORS = [
  "#1e3a8a",
  "#dc2626",
  "#16a34a",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#be185d",
  "#65a30d",
];

import type { Stitch } from "./types";

function stitchesToSVG(
  stitches: Stitch[],
  width: number,
  height: number
): string {
  if (stitches.length === 0) return "";

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const s of stitches) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
  }

  const rangeX = maxX - minX || 1;
  const rangeY = maxY - minY || 1;
  const padding = 5;

  const scaleX = (width - padding * 2) / rangeX;
  const scaleY = (height - padding * 2) / rangeY;
  const scale = Math.min(scaleX, scaleY);

  const offsetX = padding + (width - padding * 2 - rangeX * scale) / 2;
  const offsetY = padding + (height - padding * 2 - rangeY * scale) / 2;

  function tx(x: number) {
    return offsetX + (x - minX) * scale;
  }
  function ty(y: number) {
    return offsetY + (y - minY) * scale;
  }

  let colorIdx = 0;
  let paths = "";
  let currentPath = "";
  let lastWasMove = true;

  for (const s of stitches) {
    if (s.type === "end") break;
    if (s.type === "color_change") {
      if (currentPath) {
        paths += `<path d="${currentPath}" stroke="${STITCH_COLORS[colorIdx % STITCH_COLORS.length]}" fill="none" stroke-width="0.8" stroke-linecap="round"/>`;
      }
      currentPath = "";
      colorIdx++;
      lastWasMove = true;
      continue;
    }
    if (s.type === "move" || lastWasMove) {
      currentPath += `M${tx(s.x).toFixed(1)},${ty(s.y).toFixed(1)}`;
      lastWasMove = s.type === "move";
      continue;
    }
    currentPath += `L${tx(s.x).toFixed(1)},${ty(s.y).toFixed(1)}`;
  }

  if (currentPath) {
    paths += `<path d="${currentPath}" stroke="${STITCH_COLORS[colorIdx % STITCH_COLORS.length]}" fill="none" stroke-width="0.8" stroke-linecap="round"/>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#fafafa" rx="4"/>${paths}</svg>`;
}
