/**
 * PES (Brother) stitch file parser.
 *
 * PES files contain a PEC (Physical Embroidery Container) section.
 * Header starts with "#PES" magic, pecStart offset at bytes 8–11 (LE uint32).
 * PEC section has its own header (including color table), then stitch data.
 * Stitch data: 2-byte records with signed coordinates.
 *   - Values 0x00–0x7F: positive displacement (0–127)
 *   - Values 0x80–0xFF with bit patterns encode jumps, color changes, or end
 *   - 0xFF 0x00: end of stitches
 *   - 0xFE 0xB0 (nn): color change
 *   - High-bit set on either byte: 12-bit signed displacement (jump/trim)
 * Coordinates are in 1/10 mm units.
 */
import type { Stitch, StitchFile } from "./types";
import { computeMetadata } from "./types";

function readPECStitches(data: Uint8Array, offset: number): Stitch[] {
  const stitches: Stitch[] = [];
  let x = 0;
  let y = 0;
  let i = offset;

  while (i + 1 < data.length) {
    let dx: number;
    let dy: number;
    let isJump = false;

    const val1 = data[i];
    const val2 = data[i + 1];

    // End marker
    if (val1 === 0xff && val2 === 0x00) {
      stitches.push({ x, y, type: "end" });
      break;
    }

    // Color change: 0xFE 0xB0 followed by color index
    if (val1 === 0xfe && val2 === 0xb0) {
      if (i + 2 >= data.length) break; // bounds check: need at least 3 bytes (fixes defect 1.6)
      i += 3; // skip 0xFE, 0xB0, color_index
      stitches.push({ x, y, type: "color_change" });
      continue;
    }

    // Decode X displacement
    if (val1 & 0x80) {
      // 12-bit signed value (high byte in val1, low byte in val2)
      dx = ((val1 & 0x0f) << 8) | val2;
      if (val1 & 0x20) dx -= 4096; // sign bit
      if (val1 & 0x10) isJump = true; // trim/jump flag
      i += 2;

      // Now read Y
      if (i + 1 >= data.length) break;
      const val3 = data[i];
      const val4 = data[i + 1];

      if (val3 & 0x80) {
        dy = ((val3 & 0x0f) << 8) | val4;
        if (val3 & 0x20) dy -= 4096;
        if (val3 & 0x10) isJump = true;
        i += 2;
      } else {
        dy = val3 > 63 ? val3 - 128 : val3;
        i += 1;
      }
    } else {
      dx = val1 > 63 ? val1 - 128 : val1;

      if (val2 & 0x80) {
        // Y is 12-bit
        if (i + 2 >= data.length) break;
        const val3 = data[i + 2];
        dy = ((val2 & 0x0f) << 8) | val3;
        if (val2 & 0x20) dy -= 4096;
        if (val2 & 0x10) isJump = true;
        i += 3;
      } else {
        dy = val2 > 63 ? val2 - 128 : val2;
        i += 2;
      }
    }

    x += dx;
    y += dy;

    if (isJump) {
      stitches.push({ x, y, type: "move" });
    } else {
      stitches.push({ x, y, type: "normal" });
    }
  }

  return stitches;
}

export function parsePES(buffer: ArrayBuffer): StitchFile {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Validate magic "#PES"
  if (
    data.length < 12 ||
    data[0] !== 0x23 || // #
    data[1] !== 0x50 || // P
    data[2] !== 0x45 || // E
    data[3] !== 0x53 // S
  ) {
    throw new Error("Not a valid PES file");
  }

  // PEC section offset at bytes 8–11 (little-endian uint32)
  const pecStart = view.getUint32(8, true);
  if (pecStart + 532 >= data.length) {
    throw new Error("PES file truncated: PEC section out of bounds");
  }

  // PEC header: 48 bytes of label, then palette info
  // Stitch data starts 532 bytes into the PEC section
  const stitchDataOffset = pecStart + 532;

  const stitches = readPECStitches(data, stitchDataOffset);

  return { format: "PES", stitches, metadata: computeMetadata(stitches) };
}
