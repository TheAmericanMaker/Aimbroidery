import { query, execute } from "./database";

export type TemplateType =
  | "proof_request"
  | "approval_confirmed"
  | "revision_request"
  | "order_status_quote"
  | "order_status_approved"
  | "order_status_in_production"
  | "order_status_completed"
  | "order_status_delivered";

export interface EmailTemplate {
  id: number;
  name: string;
  template_type: TemplateType;
  subject_template: string;
  body_template: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export async function getAllTemplates(): Promise<EmailTemplate[]> {
  return query<EmailTemplate>("SELECT * FROM email_templates ORDER BY id");
}

export async function getTemplate(type: TemplateType): Promise<EmailTemplate | null> {
  const rows = await query<EmailTemplate>(
    "SELECT * FROM email_templates WHERE template_type = $1 AND is_active = 1 LIMIT 1",
    [type]
  );
  return rows[0] ?? null;
}

export async function saveTemplate(id: number, subject: string, body: string): Promise<void> {
  await execute(
    "UPDATE email_templates SET subject_template = $1, body_template = $2, updated_at = datetime('now') WHERE id = $3",
    [subject, body, id]
  );
}

/** Replace {{variable}} placeholders in a template string. */
export function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? `{{${key}}}`);
}

/** Build the "Best regards, ..." signature block, omitting blank phone/email lines. */
export function buildSignature(biz: {
  business_name: string;
  business_phone: string;
  business_email: string;
}): string {
  return [
    "Best regards,",
    biz.business_name,
    biz.business_phone ? `Phone: ${biz.business_phone}` : "",
    biz.business_email ? `Email: ${biz.business_email}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
