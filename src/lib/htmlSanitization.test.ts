/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { sanitizeAiMarkdown, sanitizeEmailHtml } from "./htmlSanitization";

describe("HTML sanitization", () => {
  it("keeps only renderer-generated AI markdown markup", () => {
    const sanitized = sanitizeAiMarkdown(
      '<h3 class="ai-h3" onclick="alert(1)">Title</h3><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a>',
    );

    expect(sanitized).toBe('<h3 class="ai-h3">Title</h3>link');
  });

  it("removes executable and interactive content from email HTML", () => {
    const sanitized = sanitizeEmailHtml(
      '<p onclick="alert(1)" style="background:url(https://tracker.example/pixel)">Hello</p><script>alert(1)</script><form><input formaction="https://evil.example"></form><iframe src="https://evil.example"></iframe><svg><a xlink:href="javascript:alert(1)">x</a></svg>',
    );

    expect(sanitized).toBe("<p>Hello</p>");
  });

  it("blocks active links and remote image tracking while preserving readable email content", () => {
    const sanitized = sanitizeEmailHtml(
      '<h2>Receipt</h2><a href="javascript:alert(1)">bad</a><a href="https://example.com/order">order</a><img src="https://tracker.example/pixel" srcset="https://tracker.example/2x 2x" alt="logo"><table><tbody><tr><td>Total</td></tr></tbody></table>',
    );

    expect(sanitized).not.toContain("javascript:");
    expect(sanitized).not.toContain("tracker.example");
    expect(sanitized).toContain('<a href="https://example.com/order">order</a>');
    expect(sanitized).toContain('<img alt="logo">');
    expect(sanitized).toContain("<td>Total</td>");
  });
});
