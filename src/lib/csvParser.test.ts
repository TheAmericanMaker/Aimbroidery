/**
 * Tests for the quote-aware CSV parser (#170).
 *
 * The key regression: a quoted field containing an embedded newline must stay in
 * one record instead of splitting mid-row and misaligning every later column.
 */

import { describe, it, expect } from "vitest";
import { parseCSV } from "./csvParser";

describe("parseCSV", () => {
  it("parses a basic header + rows", () => {
    const { headers, rows } = parseCSV("name,email\nAda,ada@x.com\nGrace,grace@y.com");
    expect(headers).toEqual(["name", "email"]);
    expect(rows).toEqual([
      { name: "Ada", email: "ada@x.com" },
      { name: "Grace", email: "grace@y.com" },
    ]);
  });

  it("keeps commas inside quoted fields", () => {
    const { rows } = parseCSV('name,address\n"Doe, John","1 Main St, Apt 2"');
    expect(rows[0]).toEqual({ name: "Doe, John", address: "1 Main St, Apt 2" });
  });

  it("keeps embedded newlines inside quoted fields (the #170 regression)", () => {
    const csv = 'name,notes\n"Ada","line one\nline two"\n"Grace","ok"';
    const { rows } = parseCSV(csv);
    expect(rows).toHaveLength(2); // NOT 3 — the embedded newline must not split the row
    expect(rows[0]).toEqual({ name: "Ada", notes: "line one\nline two" });
    expect(rows[1]).toEqual({ name: "Grace", notes: "ok" });
  });

  it("unescapes doubled quotes", () => {
    const { rows } = parseCSV('name,quote\nAda,"She said ""hi"" today"');
    expect(rows[0]).toEqual({ name: "Ada", quote: 'She said "hi" today' });
  });

  it("handles CRLF line endings", () => {
    const { headers, rows } = parseCSV("a,b\r\n1,2\r\n3,4");
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
  });

  it("skips blank lines", () => {
    const { rows } = parseCSV("a,b\n1,2\n\n3,4\n");
    expect(rows).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
  });

  it("returns empty for empty input", () => {
    expect(parseCSV("")).toEqual({ headers: [], rows: [] });
    expect(parseCSV("\n\n")).toEqual({ headers: [], rows: [] });
  });

  it("fills missing trailing columns with empty strings", () => {
    const { rows } = parseCSV("a,b,c\n1,2");
    expect(rows[0]).toEqual({ a: "1", b: "2", c: "" });
  });
});
