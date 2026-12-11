import { describe, it, expect } from "vitest";
import { parseDST } from "./parseDST";
import { parsePES } from "./parsePES";
import { parseJEF } from "./parseJEF";
import { parseEXP } from "./parseEXP";
import { detectFormat, supportsPreview, generateStitchPreview } from "./index";

// --- Helpers to build minimal test buffers ---

function makeDSTBuffer(records: number[][]): ArrayBuffer {
  // 512-byte header starting with "LA:" + stitch records
  const header = new Uint8Array(512);
  header[0] = 0x4c; // L
  header[1] = 0x41; // A
  header[2] = 0x3a; // :
  const body = new Uint8Array(records.length * 3);
  records.forEach((r, i) => {
    body[i * 3] = r[0];
    body[i * 3 + 1] = r[1];
    body[i * 3 + 2] = r[2];
  });
  const buf = new Uint8Array(512 + body.length);
  buf.set(header);
  buf.set(body, 512);
  return buf.buffer;
}

function makePESBuffer(pecStitchBytes: number[]): ArrayBuffer {
  // Minimal PES: "#PES" magic + version + pecStart at bytes 8-11
  // pecStart points to PEC section, stitch data at pecStart+532
  const pecStart = 48; // minimal PES header
  const totalSize = pecStart + 532 + pecStitchBytes.length;
  const buf = new Uint8Array(totalSize);
  // Magic
  buf[0] = 0x23; buf[1] = 0x50; buf[2] = 0x45; buf[3] = 0x53;
  // Version "0001"
  buf[4] = 0x30; buf[5] = 0x30; buf[6] = 0x30; buf[7] = 0x31;
  // pecStart (little-endian)
  const view = new DataView(buf.buffer);
  view.setUint32(8, pecStart, true);
  // Write stitch bytes at pecStart + 532
  const stitchOffset = pecStart + 532;
  for (let i = 0; i < pecStitchBytes.length; i++) {
    buf[stitchOffset + i] = pecStitchBytes[i];
  }
  return buf.buffer;
}

function makeJEFBuffer(stitchBytes: number[]): ArrayBuffer {
  // 116-byte header + stitch data
  const colorCount = 1;
  const offset = 116 + colorCount * 4;
  const totalSize = offset + stitchBytes.length;
  const buf = new Uint8Array(totalSize);
  const view = new DataView(buf.buffer);
  // Stitch data offset
  view.setInt32(0, offset, true);
  // Color count
  view.setInt32(24, colorCount, true);
  // Write stitch data
  for (let i = 0; i < stitchBytes.length; i++) {
    buf[offset + i] = stitchBytes[i];
  }
  return buf.buffer;
}

function makeEXPBuffer(bytes: number[]): ArrayBuffer {
  const buf = new Uint8Array(bytes);
  return buf.buffer;
}

// --- Tests ---

describe("DST parser", () => {
  it("parses a minimal DST file with end marker", () => {
    // Two normal stitches then end (0xF3)
    const result = parseDST(
      makeDSTBuffer([
        [0x01, 0x80, 0x00], // dx=+1, dy=+1, normal
        [0x04, 0x20, 0x00], // dx=+9, dy=+9, normal
        [0x00, 0x00, 0xf3], // end
      ])
    );
    expect(result.format).toBe("DST");
    expect(result.stitches.length).toBe(3);
    expect(result.stitches[0].type).toBe("normal");
    expect(result.stitches[1].type).toBe("normal");
    expect(result.stitches[2].type).toBe("end");
    expect(result.metadata.stitchCount).toBe(2);
  });

  it("detects color changes", () => {
    const result = parseDST(
      makeDSTBuffer([
        [0x01, 0x80, 0x00], // normal
        [0x00, 0x00, 0xc3], // color change
        [0x01, 0x80, 0x00], // normal
        [0x00, 0x00, 0xf3], // end
      ])
    );
    expect(result.metadata.colorChanges).toBe(1);
    expect(result.stitches[1].type).toBe("color_change");
  });
});

describe("PES parser", () => {
  it("parses a minimal PES file", () => {
    // Two 7-bit stitches (dx=10, dy=20 and dx=5, dy=15) then end marker (0xFF 0x00)
    const result = parsePES(
      makePESBuffer([10, 20, 5, 15, 0xff, 0x00])
    );
    expect(result.format).toBe("PES");
    expect(result.stitches.length).toBe(3); // 2 normal + end
    expect(result.stitches[0].type).toBe("normal");
    expect(result.stitches[0].x).toBe(10);
    expect(result.stitches[0].y).toBe(20);
    expect(result.stitches[2].type).toBe("end");
    expect(result.metadata.stitchCount).toBe(2);
  });

  it("detects color changes", () => {
    const result = parsePES(
      makePESBuffer([10, 20, 0xfe, 0xb0, 0x02, 5, 15, 0xff, 0x00])
    );
    expect(result.metadata.colorChanges).toBe(1);
  });

  it("rejects non-PES files", () => {
    const buf = new ArrayBuffer(100);
    expect(() => parsePES(buf)).toThrow("Not a valid PES file");
  });
});

describe("JEF parser", () => {
  it("parses a minimal JEF file", () => {
    // Normal stitch (10, 20), then end (0x80, 0x10)
    const result = parseJEF(makeJEFBuffer([10, 20, 0x80, 0x10]));
    expect(result.format).toBe("JEF");
    expect(result.stitches.length).toBe(2); // 1 normal + end
    expect(result.stitches[0].type).toBe("normal");
    expect(result.stitches[0].x).toBe(10);
    expect(result.stitches[0].y).toBe(-20); // Y inverted in JEF
    expect(result.metadata.stitchCount).toBe(1);
  });

  it("handles color changes and moves", () => {
    const result = parseJEF(
      makeJEFBuffer([
        10, 20,       // normal stitch
        0x80, 0x01,   // color change
        0x80, 0x02,   // move marker
        5, 15,        // move displacement
        3, 7,         // normal stitch
        0x80, 0x10,   // end
      ])
    );
    expect(result.metadata.colorChanges).toBe(1);
    expect(result.stitches.find((s) => s.type === "move")).toBeTruthy();
  });
});

describe("EXP parser", () => {
  it("parses a minimal EXP file", () => {
    const result = parseEXP(makeEXPBuffer([10, 20, 5, 15]));
    expect(result.format).toBe("EXP");
    expect(result.stitches.length).toBe(3); // 2 normal + auto-end
    expect(result.metadata.stitchCount).toBe(2);
    expect(result.stitches[0].x).toBe(10);
    expect(result.stitches[0].y).toBe(-20); // Y inverted in EXP
  });

  it("handles negative displacements (signed bytes)", () => {
    // 0xF6 = -10, 0xEC = -20 (then Y inverted: +20)
    const result = parseEXP(makeEXPBuffer([0xf6, 0xec]));
    expect(result.stitches[0].x).toBe(-10);
    expect(result.stitches[0].y).toBe(20); // -(-20) = 20
  });

  it("detects color changes and jumps", () => {
    const result = parseEXP(
      makeEXPBuffer([
        10, 20,        // normal
        0x80, 0x01,    // color change
        0x80, 0x04,    // jump marker
        5, 15,         // jump displacement
        3, 7,          // normal
      ])
    );
    expect(result.metadata.colorChanges).toBe(1);
    expect(result.stitches.find((s) => s.type === "move")).toBeTruthy();
  });
});

describe("Format detection", () => {
  it("detects PES from header", () => {
    const buf = makePESBuffer([0xff, 0x00]);
    expect(detectFormat(buf)).toBe("PES");
  });

  it("detects DST from header", () => {
    const buf = makeDSTBuffer([[0x00, 0x00, 0xf3]]);
    expect(detectFormat(buf)).toBe("DST");
  });

  it("detects JEF from header", () => {
    const buf = makeJEFBuffer([0x80, 0x10]);
    expect(detectFormat(buf)).toBe("JEF");
  });

  it("falls back to extension for EXP", () => {
    const buf = makeEXPBuffer([10, 20]);
    expect(detectFormat(buf, "test.exp")).toBe("EXP");
  });

  it("returns null for unknown format", () => {
    const buf = new ArrayBuffer(10);
    expect(detectFormat(buf)).toBeNull();
  });
});

describe("supportsPreview", () => {
  it("returns true for all supported formats", () => {
    expect(supportsPreview("DST")).toBe(true);
    expect(supportsPreview("PES")).toBe(true);
    expect(supportsPreview("JEF")).toBe(true);
    expect(supportsPreview("EXP")).toBe(true);
    expect(supportsPreview("dst")).toBe(true);
  });

  it("returns false for unsupported formats", () => {
    expect(supportsPreview("ISI")).toBe(false);
    expect(supportsPreview("PDF")).toBe(false);
  });
});

describe("generateStitchPreview", () => {
  it("generates SVG data URI for DST", () => {
    const buf = makeDSTBuffer([
      [0x01, 0x80, 0x00],
      [0x04, 0x20, 0x00],
      [0x00, 0x00, 0xf3],
    ]);
    const result = generateStitchPreview(buf, "DST", 200, 200);
    expect(result).not.toBeNull();
    expect(result!.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });

  it("generates SVG data URI for PES", () => {
    const buf = makePESBuffer([10, 20, 5, 15, 0xff, 0x00]);
    const result = generateStitchPreview(buf, "PES", 200, 200);
    expect(result).not.toBeNull();
  });

  it("generates SVG data URI for JEF", () => {
    const buf = makeJEFBuffer([10, 20, 5, 15, 0x80, 0x10]);
    const result = generateStitchPreview(buf, "JEF", 200, 200);
    expect(result).not.toBeNull();
  });

  it("generates SVG data URI for EXP", () => {
    const buf = makeEXPBuffer([10, 20, 5, 15]);
    const result = generateStitchPreview(buf, "EXP", 200, 200);
    expect(result).not.toBeNull();
  });
});
