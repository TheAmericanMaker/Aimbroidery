/**
 * Manufacturer thread color databases.
 * Maps brand + color_code to hex values for auto-population.
 * Covers the most commonly used Isacord and Madeira Rayon colors.
 */

const isacordColors: Record<string, string> = {
  "0010": "#FFFFFF", "0015": "#F5F5DC", "0101": "#FDFDF0", "0105": "#FFFDD0",
  "0108": "#FFF8E7", "0111": "#FAEBD7", "0120": "#F0E68C", "0130": "#FCF3CF",
  "0131": "#FFF44F", "0132": "#FFD700", "0200": "#FFE4C4", "0210": "#FFDAB9",
  "0220": "#FFB347", "0221": "#FF8C00", "0230": "#FF7F50", "0250": "#FF6347",
  "0270": "#CD5C5C", "0501": "#FFC0CB", "0504": "#FFB6C1", "0506": "#FF69B4",
  "0520": "#FF1493", "0600": "#FF0000", "0700": "#DC143C", "0703": "#8B0000",
  "0711": "#800000", "0800": "#E6E6FA", "0810": "#DA70D6", "0840": "#9932CC",
  "0900": "#4B0082", "1000": "#7B68EE", "1030": "#6A5ACD", "1031": "#0000CD",
  "1032": "#00008B", "1042": "#191970", "1100": "#87CEEB", "1102": "#4169E1",
  "1120": "#0000FF", "1210": "#00CED1", "1220": "#008B8B", "1230": "#20B2AA",
  "1300": "#00FFFF", "1305": "#40E0D0", "1310": "#48D1CC", "1500": "#32CD32",
  "1510": "#228B22", "1532": "#006400", "1600": "#00FF00", "1640": "#ADFF2F",
  "1701": "#556B2F", "1702": "#808000", "1703": "#6B8E23", "1704": "#8FBC8F",
  "1840": "#2F4F4F", "2000": "#A0522D", "2001": "#8B4513", "2010": "#D2691E",
  "2011": "#CD853F", "2012": "#DEB887", "2014": "#D2B48C", "2020": "#F5DEB3",
  "2100": "#FAFAD2", "2110": "#EEE8AA", "2113": "#DAA520", "2115": "#B8860B",
  "2150": "#BDB76B", "2153": "#A9A9A9", "2155": "#808080", "2171": "#696969",
  "2200": "#C0C0C0", "2210": "#D3D3D3", "2220": "#DCDCDC", "2500": "#C19A6B",
  "2564": "#A52A2A", "2566": "#BC8F8F", "2570": "#E9967A", "2600": "#D2B48C",
  "2605": "#F4A460", "2630": "#DAA520", "2640": "#B8860B", "2650": "#CD853F",
  "2660": "#8B4513", "2674": "#A0522D", "2776": "#D2691E",
  "3265": "#FFD1DC", "3270": "#FF82AB", "3311": "#FF6EB4", "3406": "#FF6347",
  "3500": "#FF4500", "3510": "#FF0000", "3520": "#DC143C", "3530": "#B22222",
  "3540": "#8B0000", "3543": "#660000", "3600": "#FF7F50", "3610": "#FF6347",
  "3620": "#FF4500", "3700": "#FF8C00", "3713": "#FFA500", "3720": "#FFD700",
  "3730": "#FFFF00", "3740": "#9ACD32", "3750": "#6B8E23", "3760": "#556B2F",
  "3770": "#2E8B57", "3842": "#00FF7F", "3900": "#00CED1", "3910": "#00BFFF",
  "3920": "#1E90FF", "3930": "#0000FF", "3940": "#0000CD", "3950": "#191970",
  "3953": "#4B0082", "3960": "#9400D3", "3971": "#8A2BE2",
  "4010": "#FFFFFF", "4032": "#F5F5F5", "4071": "#DCDCDC", "4073": "#C0C0C0",
  "4074": "#A9A9A9", "4240": "#808080", "4250": "#696969", "4260": "#585858",
  "5374": "#444444", "5555": "#333333", "5565": "#222222", "5866": "#1C1C1C",
  "5944": "#000000",
};

const madeiraColors: Record<string, string> = {
  "1000": "#FFFFFF", "1001": "#FFFFF0", "1010": "#FFF8DC", "1012": "#FFFACD",
  "1023": "#FFD700", "1024": "#FFA500", "1025": "#FF8C00", "1037": "#FF7F50",
  "1040": "#FF6347", "1046": "#CD5C5C", "1047": "#B22222", "1049": "#8B0000",
  "1051": "#C71585", "1054": "#FF1493", "1058": "#FF69B4", "1059": "#FFB6C1",
  "1060": "#FFC0CB", "1066": "#FFE4E1", "1070": "#800000", "1074": "#A52A2A",
  "1078": "#DC143C", "1080": "#FF0000", "1082": "#FF4500", "1100": "#FAFAD2",
  "1101": "#F0E68C", "1105": "#FFD700", "1107": "#DAA520", "1108": "#B8860B",
  "1120": "#D2B48C", "1126": "#DEB887", "1128": "#CD853F", "1129": "#8B4513",
  "1130": "#A0522D", "1131": "#D2691E", "1133": "#F4A460", "1134": "#FAEBD7",
  "1137": "#FFDEAD", "1145": "#FFE4B5", "1152": "#FFDAB9", "1153": "#FFEFD5",
  "1155": "#FFF0E0", "1160": "#E6E6FA", "1161": "#D8BFD8", "1163": "#DDA0DD",
  "1168": "#BA55D3", "1169": "#9932CC", "1172": "#800080", "1176": "#4B0082",
  "1177": "#6A5ACD", "1180": "#7B68EE", "1181": "#6495ED", "1182": "#4169E1",
  "1186": "#0000CD", "1190": "#191970", "1195": "#000080", "1196": "#00008B",
  "1197": "#1E90FF", "1198": "#00BFFF", "1200": "#87CEEB", "1201": "#ADD8E6",
  "1205": "#B0E0E6", "1210": "#AFEEEE", "1220": "#00CED1", "1222": "#48D1CC",
  "1225": "#20B2AA", "1228": "#008B8B", "1230": "#008080", "1240": "#2F4F4F",
  "1242": "#006400", "1249": "#228B22", "1250": "#32CD32", "1251": "#00FF00",
  "1303": "#7CFC00", "1306": "#ADFF2F", "1307": "#9ACD32", "1310": "#6B8E23",
  "1313": "#556B2F", "1314": "#808000", "1317": "#BDB76B", "1320": "#8FBC8F",
  "1325": "#2E8B57", "1328": "#3CB371", "1330": "#66CDAA", "1400": "#696969",
  "1401": "#808080", "1404": "#A9A9A9", "1410": "#C0C0C0", "1413": "#D3D3D3",
  "1418": "#DCDCDC", "1420": "#F5F5F5", "1500": "#000000", "1502": "#1C1C1C",
  "1506": "#2F2F2F", "1510": "#404040", "1513": "#555555",
};

const colorDatabases: Record<string, Record<string, string>> = {
  isacord: isacordColors,
  madeira: madeiraColors,
};

// Aliases for brand name matching
const brandAliases: Record<string, string> = {
  isacord: "isacord",
  "isacord polyester": "isacord",
  madeira: "madeira",
  "madeira rayon": "madeira",
  "madeira polyneon": "madeira",
  "madeira classic": "madeira",
};

/**
 * Look up a hex color from a thread brand + color code.
 * Returns the hex color string or null if no match found.
 */
export function lookupThreadColor(brand: string, colorCode: string): string | null {
  if (!brand || !colorCode) return null;

  const normalizedBrand = brand.toLowerCase().trim();
  const dbKey = brandAliases[normalizedBrand] || normalizedBrand;
  const db = colorDatabases[dbKey];
  if (!db) return null;

  // Try exact match
  const code = colorCode.trim();
  if (db[code]) return db[code];

  // Try with/without leading zeros
  const padded = code.padStart(4, "0");
  if (db[padded]) return db[padded];

  const stripped = code.replace(/^0+/, "");
  for (const [key, val] of Object.entries(db)) {
    if (key.replace(/^0+/, "") === stripped) return val;
  }

  return null;
}

/**
 * Get the list of supported brand names.
 */
export function getSupportedBrands(): string[] {
  return Object.keys(colorDatabases).map((b) => b.charAt(0).toUpperCase() + b.slice(1));
}
