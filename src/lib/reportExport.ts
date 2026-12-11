import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { toCsv } from "./csvExport";

/** Shape accepted by all export functions. */
export interface ExportData {
  name: string;
  title: string;
  headers: string[];
  headerLabels?: string[];
  rows: Record<string, unknown>[];
  summaryCards?: { label: string; value: string }[];
  dateRange?: string;
}

/* ------------------------------------------------------------------ */
/*  CSV                                                                */
/* ------------------------------------------------------------------ */

export function exportCsv(data: ExportData): string {
  return toCsv(data.headerLabels ?? data.headers, data.rows);
}

/* ------------------------------------------------------------------ */
/*  Excel (.xlsx)                                                      */
/* ------------------------------------------------------------------ */

export function exportExcel(data: ExportData): Uint8Array {
  const wb = XLSX.utils.book_new();

  const aoaRows: unknown[][] = [];

  // Title row
  aoaRows.push([data.title]);
  if (data.dateRange) aoaRows.push([data.dateRange]);
  aoaRows.push([]); // blank row

  // Summary cards (two-column layout)
  if (data.summaryCards?.length) {
    for (const card of data.summaryCards) {
      aoaRows.push([card.label, card.value]);
    }
    aoaRows.push([]);
  }

  // Column headers
  const labels = data.headerLabels ?? data.headers;
  aoaRows.push(labels);

  // Data rows
  for (const row of data.rows) {
    aoaRows.push(data.headers.map((h) => row[h] ?? ""));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoaRows);

  // Auto-size columns (approximate)
  ws["!cols"] = labels.map((label, i) => {
    let maxLen = label.length;
    for (const row of data.rows) {
      const val = row[data.headers[i]];
      const len = val == null ? 0 : String(val).length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(maxLen + 2, 40) };
  });

  XLSX.utils.book_append_sheet(wb, ws, "Report");
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(buf);
}

/* ------------------------------------------------------------------ */
/*  PDF                                                                */
/* ------------------------------------------------------------------ */

export function exportPdf(data: ExportData): Uint8Array {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "letter" });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 15;

  // Title
  doc.setFontSize(16);
  doc.setTextColor(59, 130, 246); // #3b82f6
  doc.text(data.title, pageWidth / 2, y, { align: "center" });
  y += 7;

  // Date range
  if (data.dateRange) {
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text(data.dateRange, pageWidth / 2, y, { align: "center" });
    y += 7;
  }

  // Summary cards
  if (data.summaryCards?.length) {
    const cardBody = data.summaryCards.map((c) => [c.label, c.value]);
    autoTable(doc, {
      startY: y,
      head: [["Metric", "Value"]],
      body: cardBody,
      theme: "grid",
      headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: "bold", fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      tableWidth: 120,
      margin: { left: (pageWidth - 120) / 2 },
    });
    // Get the Y position after the summary table for the next element
    const prev = (doc as unknown as Record<string, Record<string, number>>).lastAutoTable;
    y = (prev?.finalY ?? y) + 8;
  }

  // Main data table — autoTable handles page breaks automatically
  const labels = data.headerLabels ?? data.headers;
  const body = data.rows.map((row) =>
    data.headers.map((h) => {
      const v = row[h];
      return v == null ? "" : String(v);
    }),
  );

  autoTable(doc, {
    startY: y,
    head: [labels],
    body,
    theme: "striped",
    headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: "bold", fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    alternateRowStyles: { fillColor: [245, 247, 250] },
    margin: { left: 10, right: 10 },
    styles: { cellPadding: 2, overflow: "linebreak" },
    showHead: "everyPage",
  });

  return new Uint8Array(doc.output("arraybuffer"));
}
