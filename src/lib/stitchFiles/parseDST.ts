/**
 * DST (Tajima) stitch file parser.
 * Format: 512-byte ASCII header, then 3-byte stitch records.
 * Coordinates in 1/10 mm units.
 */
import type { Stitch, StitchFile } from "./types";
import { computeMetadata } from "./types";

export function parseDST(buffer: ArrayBuffer): StitchFile {
  const data = new Uint8Array(buffer);
  const stitches: Stitch[] = [];
  let x = 0;
  let y = 0;

  // Start after 512-byte header
  for (let i = 512; i + 2 < data.length; i += 3) {
    const b0 = data[i];
    const b1 = data[i + 1];
    const b2 = data[i + 2];

    // DST displacement decoding (3-byte record)
    let dx = 0;
    if (b0 & 0x01) dx += 1;
    if (b0 & 0x02) dx -= 1;
    if (b0 & 0x04) dx += 9;
    if (b0 & 0x08) dx -= 9;
    if (b1 & 0x01) dx += 3;
    if (b1 & 0x02) dx -= 3;
    if (b1 & 0x04) dx += 27;
    if (b1 & 0x08) dx -= 27;
    if (b2 & 0x01) dx += 81;
    if (b2 & 0x02) dx -= 81;

    let dy = 0;
    if (b0 & 0x80) dy += 1;
    if (b0 & 0x40) dy -= 1;
    if (b0 & 0x20) dy += 9;
    if (b0 & 0x10) dy -= 9;
    if (b1 & 0x80) dy += 3;
    if (b1 & 0x40) dy -= 3;
    if (b1 & 0x20) dy += 27;
    if (b1 & 0x10) dy -= 27;
    if (b2 & 0x80) dy += 81;
    if (b2 & 0x40) dy -= 81;

    x += dx;
    y += dy;

    // Check for end of data
    if ((b2 & 0xf3) === 0xf3) {
      stitches.push({ x, y, type: "end" });
      break;
    }

    // Check for color change
    if ((b2 & 0xc3) === 0xc3) {
      stitches.push({ x, y, type: "color_change" });
      continue;
    }

    // Check for move/jump
    if (b2 & 0x83) {
      stitches.push({ x, y, type: "move" });
      continue;
    }

    stitches.push({ x, y, type: "normal" });
  }

  return { format: "DST", stitches, metadata: computeMetadata(stitches) };
}
