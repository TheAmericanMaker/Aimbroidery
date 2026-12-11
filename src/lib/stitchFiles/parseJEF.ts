/**
 * JEF (Janome) stitch file parser.
 *
 * Header: 116+ bytes containing metadata.
 *   Bytes 0–3: Stitch data offset (LE int32)
 *   Bytes 24–27: Color count (LE int32)
 *   Bytes 28–31: Stitch count (LE int32)
 *   Bytes 32–35: Hoop ID (LE int32)
 *   Bytes 36–51: Design bounds (LE int32 × 4: left, top, right, bottom) in 1/10mm
 *
 * After the fixed header, there are (colorCount) × 4 bytes of color indices.
 *
 * Stitch data: 2-byte records (signed bytes: dx, dy).
 *   - (0x80, 0x01): color change
 *   - (0x80, 0x02): move/jump — followed by 2 more bytes (dx, dy) for the move
 *   - (0x80, 0x10): end of data
 *   - Otherwise: signed byte pair (dx, dy) in 1/10mm
 */
import type { Stitch, StitchFile } from "./types";
import { computeMetadata } from "./types";

function signed(v: number): number {
  return v > 127 ? v - 256 : v;
}

export function parseJEF(buffer: ArrayBuffer): StitchFile {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (data.length < 116) {
    throw new Error("Not a valid JEF file: too small");
  }

  // Stitch data offset
  const stitchOffset = view.getInt32(0, true);
  if (stitchOffset < 0 || stitchOffset >= data.length) {
    throw new Error("JEF file truncated: invalid stitch data offset");
  }

  const stitches: Stitch[] = [];
  let x = 0;
  let y = 0;
  let i = stitchOffset;

  while (i + 1 < data.length) {
    const b0 = data[i];
    const b1 = data[i + 1];

    if (b0 === 0x80 && b1 === 0x10) {
      // End of data
      stitches.push({ x, y, type: "end" });
      break;
    }

    if (b0 === 0x80 && b1 === 0x01) {
      // Color change
      stitches.push({ x, y, type: "color_change" });
      i += 2;
      continue;
    }

    if (b0 === 0x80 && b1 === 0x02) {
      // Move/jump — next 2 bytes are the displacement
      i += 2;
      if (i + 1 >= data.length) break;
      const dx = signed(data[i]);
      const dy = -signed(data[i + 1]); // Y-axis inverted in JEF
      x += dx;
      y += dy;
      stitches.push({ x, y, type: "move" });
      i += 2;
      continue;
    }

    // Normal stitch
    const dx = signed(b0);
    const dy = -signed(b1); // Y-axis inverted in JEF
    x += dx;
    y += dy;
    stitches.push({ x, y, type: "normal" });
    i += 2;
  }

  return { format: "JEF", stitches, metadata: computeMetadata(stitches) };
}
