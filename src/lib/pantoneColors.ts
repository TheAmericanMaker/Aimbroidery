// Pantone Fashion, Home + Interiors (FHI/TCX) color lookup for embroidery
// Hex values are approximations for screen display; actual textile colors vary by substrate
// Keys are Pantone TCX codes without the "TCX" suffix (e.g., "19-4052" for Classic Blue)

const pantoneTcxMap: Record<string, string> = {
  // Whites & Off-Whites
  "11-0601": "#F4F5F0", // Bright White
  "11-0602": "#EFF0E8", // Blanc de Blanc
  "11-4800": "#E8E8E4", // Blanc
  "12-0104": "#EEF0E3", // Snow White
  "12-0712": "#F5EAC8", // Cream
  "13-0002": "#EBE9DC", // Whisper White
  "13-0905": "#EDE0C4", // Parchment
  "14-1118": "#E8D4A8", // Ivory

  // Yellows
  "11-0700": "#FBF5C8", // Pastel Yellow
  "12-0752": "#F5E6A3", // Vanilla Custard
  "12-0826": "#F5E08C", // Pale Gold
  "13-0755": "#FBDA3C", // Banana
  "13-0858": "#F9E04B", // Primrose Yellow
  "13-0940": "#F9DD5C", // Lemon
  "14-0846": "#F5C518", // Saffron
  "14-0957": "#FCB900", // Lemon Curry
  "15-0751": "#E8C820", // Vibrant Yellow
  "15-1062": "#F4A81D", // Amber

  // Oranges
  "14-1231": "#F7C08C", // Peach Nectar
  "15-1157": "#EF8822", // Autumn Maple
  "15-1164": "#F7921E", // Tangerine
  "15-1247": "#F4A060", // Melon
  "16-1340": "#E07B39", // Persimmon
  "16-1358": "#F26B38", // Orange Peel
  "16-1448": "#E8782A", // Vermillion Orange
  "16-1546": "#F27030", // Flame Orange
  "17-1462": "#E8692A", // Harvest Pumpkin

  // Reds
  "17-1544": "#D06040", // Orange Rust
  "17-1562": "#E06030", // Burnt Sienna
  "17-1763": "#D4472A", // Flame Red
  "18-1438": "#C85840", // Marsala
  "18-1550": "#CC4028", // Fiesta
  "18-1660": "#CE3A2F", // Tomato
  "18-1760": "#D4472A", // Paprika
  "18-1763": "#CC3028", // Cranberry
  "19-1557": "#A83228", // Aurora Red
  "19-1664": "#CC2529", // Flame Scarlet
  "19-1762": "#B83A3A", // Chili Pepper
  "19-1850": "#B02030", // True Red
  "19-1955": "#C41E3A", // Jester Red

  // Pinks & Roses
  "14-1513": "#F5CFC0", // Peach Blush
  "14-1911": "#F4C5C5", // Crystal Rose
  "15-1515": "#F0B8A0", // Peach Amber
  "15-1920": "#F2ADAD", // Crystal Pink
  "15-2217": "#F7B8D2", // Candy Pink
  "16-1610": "#EAB4A8", // Pale Blush
  "16-1723": "#F5908D", // Coral Rose
  "16-2120": "#F48DB4", // Rosebloom
  "17-1716": "#E8A090", // Mellow Rose
  "17-1927": "#E87878", // Rose Quartz
  "17-2034": "#E96BAE", // Fuchsia Rose
  "18-1630": "#D47878", // Dusty Rose
  "18-2043": "#CC5598", // Magenta Haze
  "19-1840": "#A83050", // Berry Red

  // Magentas & Fuchsias
  "16-3115": "#E098C8", // Pink Lavender
  "17-2230": "#E070B0", // Rose Violet
  "17-2624": "#D46FA8", // Orchid Bloom
  "18-2338": "#C050A0", // Violet Tulip
  "18-3025": "#C060A8", // Phlox
  "19-2432": "#A83280", // Berry Plum

  // Purples & Violets
  "16-3416": "#D0B8E0", // Pale Purple
  "16-3810": "#C8B4D8", // Pastel Lilac
  "17-3520": "#C0A0D0", // Lavender
  "17-3628": "#CB8DC3", // Violet Tulip
  "17-3826": "#B890C8", // Pastel Purple
  "18-3530": "#9070B0", // Violet
  "18-3633": "#8F65AA", // Amethyst Orchid
  "18-3838": "#7B5EA7", // Ultra Violet
  "19-3050": "#4A3060", // Deep Violet
  "19-3536": "#6B3D8C", // Grape Royale
  "19-3642": "#5B3A84", // Prism Violet
  "19-3748": "#6B4F9C", // Royal Purple

  // Blues - Light
  "13-4308": "#C8D8E8", // Whisper Blue
  "14-4122": "#A8D0E8", // Baby Blue
  "14-4318": "#B8D8E8", // Cerulean
  "15-3920": "#8DB5C8", // Placid Blue
  "15-4020": "#90B8CC", // Crystal Blue
  "15-4105": "#A8C0D0", // Angel Falls
  "16-4120": "#80A8C0", // Powder Blue
  "16-4132": "#7CA8C3", // Ice Blue

  // Blues - Mid
  "17-4041": "#5B82A6", // Marina Blue
  "17-4328": "#5888A8", // Country Blue
  "17-4336": "#5090B0", // Blue Fog
  "17-4724": "#4898A8", // Aquamarine
  "18-4051": "#4B7BA6", // Marina
  "18-4244": "#3D7FAD", // Cendre Blue
  "18-4440": "#2480A0", // Vallarta Blue
  "18-4528": "#3B8EA0", // Teal Blue
  "18-4733": "#2870A0", // Brilliant Blue

  // Blues - Deep
  "19-3911": "#2D2D32", // Black Iris
  "19-4024": "#1E2B5F", // Navy Peony
  "19-4052": "#0F4C81", // Classic Blue
  "19-4150": "#005B8E", // Directoire Blue
  "19-4241": "#1F3353", // Dress Blues
  "19-4340": "#1D4F6E", // Midnight Navy
  "19-4832": "#1A4060", // Majolica Blue

  // Teals & Aquas
  "15-5217": "#78C8C0", // Aqua Haze
  "15-5519": "#60C8C3", // Aqua Sky
  "16-5127": "#55A898", // Waterfall
  "16-5533": "#40B0A6", // Biscay Bay
  "17-4919": "#4898A0", // Tourmaline
  "17-5029": "#2D8F88", // Teal
  "17-5126": "#3A9E8C", // Balsam
  "18-4735": "#2880A0", // Mosaic Blue
  "18-5020": "#2E7D7A", // Deep Teal
  "19-5227": "#1A5958", // Everglade

  // Greens - Light
  "12-0225": "#CEE8A8", // Pale Green
  "13-0117": "#D0E8A8", // Sprout
  "13-0220": "#B8DC8C", // Pistachio
  "13-0640": "#C8E068", // Lime Sherbet
  "14-0232": "#97CB68", // Jade Lime
  "14-0244": "#A8D16C", // Jade
  "14-0435": "#B8D080", // Celery
  "15-0343": "#72B743", // Foliage
  "15-0545": "#8DB93A", // Lime Green

  // Greens - Mid
  "16-0237": "#5FAD30", // Peridot
  "16-0340": "#78B038", // Island Green
  "16-0430": "#8CAA60", // Jade Green
  "17-0145": "#4F8C1E", // Jasmine Green
  "17-0230": "#5A8828", // Jasper Green
  "17-0240": "#5C9040", // Greenery
  "17-0535": "#4D7C0F", // Pesto

  // Greens - Deep
  "18-0135": "#3D6B13", // Cilantro
  "18-0130": "#406030", // Garden Green
  "18-0430": "#4A6741", // Artichoke
  "19-0230": "#3C5A30", // Cactus
  "19-0323": "#344A28", // Hunter Green
  "19-0419": "#2D4A25", // Deep Forest
  "19-0420": "#2A4030", // Eden

  // Olive & Khaki
  "16-0632": "#C0A870", // Khaki
  "17-0631": "#8D7D3A", // Moss
  "17-0836": "#B09050", // Dark Khaki
  "18-0522": "#7C7840", // Fern
  "19-0622": "#5A5830", // Calla Green

  // Browns & Tans
  "15-1234": "#D4A870", // Tan
  "16-1318": "#C0987A", // Toasted Coconut
  "16-1325": "#C08858", // Caramel
  "17-1044": "#A87040", // Cinnamon
  "17-1418": "#B08060", // Tawny Brown
  "18-1048": "#8C5828", // Tobacco Brown
  "18-1142": "#9C6838", // Caramel Bisque
  "18-1238": "#986040", // Adobe
  "19-1020": "#4A2C1A", // Dark Brown
  "19-1118": "#5A3418", // Chocolate Brown
  "19-1217": "#5C3220", // Brunette / Coffee Bean

  // Grays - Light
  "12-5204": "#E0E2DF", // Lunar Rock
  "14-4102": "#C8CAC7", // Glacier Gray
  "15-0000": "#C0C0C0", // Silver
  "15-4101": "#B8BAB7", // Rainy Day
  "16-5803": "#A8AAA8", // Highrise
  "17-3911": "#B0ADA9", // Silver Gray

  // Grays - Mid
  "16-5101": "#A0A29F", // Gray Mist
  "17-4405": "#9A9B94", // Paloma
  "18-0306": "#848781", // Castor Gray
  "18-4006": "#686A68", // Quiet Shade / Sleet

  // Charcoals & Dark Grays
  "18-0510": "#606460", // Castor Gray Dark
  "19-0303": "#606260", // Granite Gray
  "19-0506": "#4A4C4A", // Forged Iron
  "19-0607": "#484848", // Raven
  "19-0608": "#404240", // Dark Shadow
  "19-5204": "#3C3E3C", // Tornado

  // Black
  "19-4005": "#231F20", // Black Beauty
  "19-4906": "#1A1A1A", // Moonless Night
};

/**
 * Look up the hex color for a Pantone TCX code.
 * Accepts formats: "19-4052", "19-4052 TCX", "19-4052TCX"
 * Returns the hex color string, or null if not found.
 */
export function lookupPantoneColor(code: string): string | null {
  if (!code || !code.trim()) return null;

  // Normalize: remove spaces, strip "TCX" suffix, uppercase
  const normalized = code
    .trim()
    .toUpperCase()
    .replace(/\s*TCX\s*$/i, "")
    .trim();

  return pantoneTcxMap[normalized] ?? null;
}

/**
 * Given a hex color, find the closest Pantone TCX code in the lookup table.
 * Returns the Pantone code (e.g. "19-4052") or null if no close match found.
 * Uses RGB distance; only returns a match within ~30 units.
 */
export function reverseLookupPantone(hex: string): string | null {
  if (!hex || hex.length < 4) return null;

  const target = hexToRgb(hex);
  if (!target) return null;

  let bestCode: string | null = null;
  let bestDist = Infinity;

  for (const [code, h] of Object.entries(pantoneTcxMap)) {
    const rgb = hexToRgb(h);
    if (!rgb) continue;
    const dist = Math.sqrt(
      Math.pow(rgb.r - target.r, 2) +
      Math.pow(rgb.g - target.g, 2) +
      Math.pow(rgb.b - target.b, 2)
    );
    if (dist < bestDist) {
      bestDist = dist;
      bestCode = code;
    }
  }

  return bestDist <= 30 ? bestCode : null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.replace("#", "");
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return null;
}

/**
 * Format a Pantone code for display: adds " TCX" suffix if not already present.
 * "19-4052" → "19-4052 TCX"
 */
export function formatPantoneCode(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (trimmed && !/TCX/.test(trimmed)) return `${trimmed} TCX`;
  return trimmed;
}
