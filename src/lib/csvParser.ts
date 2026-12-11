/**
 * Simple CSV parser that handles quoted fields and common edge cases.
 * Returns an array of row objects keyed by header names.
 *
 * Records are split with a quote-aware scanner (not a plain newline split), so a
 * quoted field containing a legitimate embedded newline stays part of one record
 * instead of splitting into two and misaligning every following column.
 */
export function parseCSV(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const records = splitIntoRecords(text);
  if (records.length === 0) return { headers: [], rows: [] };

  const headers = parseLine(records[0]);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < records.length; i++) {
    const values = parseLine(records[i]);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] || "";
    }
    rows.push(row);
  }

  return { headers, rows };
}

/**
 * Split raw CSV text into record strings, treating a newline as a record
 * separator ONLY when it is not inside a quoted field. Quote characters and any
 * embedded newlines are preserved verbatim in each record so `parseLine` can
 * re-parse fields exactly as before. Blank records are skipped (matching the
 * previous behavior of filtering out empty lines). `""` is an escaped quote and
 * does not toggle quote state.
 */
function splitIntoRecords(text: string): string[] {
  const records: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""'; // escaped quote — keep both, don't toggle
        i++;
      } else {
        inQuotes = !inQuotes;
        current += char;
      }
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && text[i + 1] === "\n") i++; // treat CRLF as one break
      if (current.trim() !== "") records.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  if (current.trim() !== "") records.push(current);
  return records;
}

function parseLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++; // skip escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        fields.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
  }
  fields.push(current.trim());
  return fields;
}
