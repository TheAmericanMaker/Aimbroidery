/**
 * EXP (Melco/Bernina) stitch file parser.
 *
 * EXP has NO header — the file is entirely 2-byte stitch records.
 * Each record: (b0, b1) where b0 = signed X displacement, b1 = signed Y displacement.
 * Special sequences:
 *   - (0x80, 0x01): color change — skip this pair, next pair is a normal stitch
 *   - (0x80, 0x04): jump/move — the next 2 bytes are the (dx, dy) of the move
 *   - (0x80, 0x80): another jump encoding (sequential jumps)
 *   - End of file = end of stitches
 * Coordinates in 1/10mm units.
 */
import type { Stitch, StitchFile } from "./types";
import { computeMetadata } from "./types";

function signed(v: number): number {
  return v > 127 ? v - 256 : v;
}

export function parseEXP(buffer: ArrayBuffer): StitchFile {
  const data = new Uint8Array(buffer);
  const stitches: Stitch[] = [];
  let x = 0;
  let y = 0;
  let i = 0;

  while (i + 1 < data.length) {
    const b0 = data[i];
    const b1 = data[i + 1];

    // Color change
    if (b0 === 0x80 && b1 === 0x01) {
      stitches.push({ x, y, type: "color_change" });
      i += 2;
      continue;
    }

    // Jump/move
    if (b0 === 0x80 && (b1 === 0x04 || b1 === 0x02)) {
      i += 2;
      if (i + 1 >= data.length) break;
      const dx = signed(data[i]);
      const dy = -signed(data[i + 1]); // Y-axis inverted in EXP
      x += dx;
      y += dy;
      stitches.push({ x, y, type: "move" });
      i += 2;
      continue;
    }

    // Sequential jump (0x80 0x80) — treat as move with zero displacement
    if (b0 === 0x80 && b1 === 0x80) {
      i += 2;
      continue;
    }

    // Normal stitch
    const dx = signed(b0);
    const dy = -signed(b1); // Y-axis inverted in EXP
    x += dx;
    y += dy;
    stitches.push({ x, y, type: "normal" });
    i += 2;
  }

  // EXP files end at EOF
  if (stitches.length > 0 && stitches[stitches.length - 1].type !== "end") {
    stitches.push({ x, y, type: "end" });
  }

  return { format: "EXP", stitches, metadata: computeMetadata(stitches) };
}
