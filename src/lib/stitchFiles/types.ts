/**
 * Unified stitch file types used across all format parsers.
 */

export interface Stitch {
  x: number;
  y: number;
  type: "normal" | "move" | "color_change" | "end";
}

export interface StitchFileMetadata {
  /** Total normal stitches (excluding moves/jumps/color changes) */
  stitchCount: number;
  /** Design width in native units (1/10 mm) */
  widthUnits: number;
  /** Design height in native units (1/10 mm) */
  heightUnits: number;
  /** Design width in inches */
  widthInches: number;
  /** Design height in inches */
  heightInches: number;
  /** Number of color changes */
  colorChanges: number;
}

export interface StitchFile {
  format: StitchFormat;
  stitches: Stitch[];
  metadata: StitchFileMetadata;
}

export type StitchFormat = "DST" | "PES" | "JEF" | "EXP";

export interface StitchParser {
  /** Parse raw binary data into a StitchFile */
  parse(buffer: ArrayBuffer): StitchFile;
}

/** All supported stitch file formats */
export const SUPPORTED_FORMATS: StitchFormat[] = ["DST", "PES", "JEF", "EXP"];

/** File extensions mapped to formats */
export const FORMAT_EXTENSIONS: Record<string, StitchFormat> = {
  ".dst": "DST",
  ".pes": "PES",
  ".jef": "JEF",
  ".exp": "EXP",
};

/**
 * Compute metadata from parsed stitch data (bounding box, stitch count, etc.)
 */
export function computeMetadata(stitches: Stitch[]): StitchFileMetadata {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  let stitchCount = 0;
  let colorChanges = 0;

  for (const s of stitches) {
    if (s.type === "end") break;
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
    if (s.type === "normal") stitchCount++;
    if (s.type === "color_change") colorChanges++;
  }

  // Stitch coordinates are in 1/10 mm (0.1mm per unit)
  const widthUnits = maxX - minX || 0;
  const heightUnits = maxY - minY || 0;

  return {
    stitchCount,
    widthUnits,
    heightUnits,
    widthInches: +(widthUnits / 254).toFixed(2), // 254 units per inch (25.4mm)
    heightInches: +(heightUnits / 254).toFixed(2),
    colorChanges,
  };
}
