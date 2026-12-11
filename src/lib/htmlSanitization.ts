import DOMPurify from "dompurify";

const AI_MARKDOWN_TAGS = [
  "br",
  "code",
  "div",
  "em",
  "h3",
  "h4",
  "h5",
  "hr",
  "li",
  "ol",
  "pre",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
];

export function sanitizeAiMarkdown(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: AI_MARKDOWN_TAGS,
    ALLOWED_ATTR: ["class"],
    ALLOW_DATA_ATTR: false,
    RETURN_TRUSTED_TYPE: false,
  });
}

export function sanitizeEmailHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: [
      "base",
      "button",
      "embed",
      "form",
      "iframe",
      "input",
      "link",
      "math",
      "meta",
      "object",
      "script",
      "style",
      "svg",
      "textarea",
    ],
    FORBID_ATTR: ["background", "formaction", "src", "srcset", "style"],
    ALLOW_DATA_ATTR: false,
    RETURN_TRUSTED_TYPE: false,
  });
}
