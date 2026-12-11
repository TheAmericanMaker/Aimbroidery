import type { SkillDefinition } from "./types";
import { getTemplate, interpolate, buildSignature } from "../../emailTemplates";
import { settingsRepo } from "../../repositories";
import { isSmtpConfigured } from "../../email";

const draftEmail: SkillDefinition = {
  name: "draft_email",
  description:
    "Draft a customer email using existing templates. Supports proof requests, approval confirmations, revision requests, and order status notifications. Returns the drafted subject and body. If SMTP is configured, includes a send-ready payload.",
  parameters: {
    type: "object",
    properties: {
      template_type: {
        type: "string",
        description: "The type of email to draft",
        enum: [
          "proof_request",
          "approval_confirmed",
          "revision_request",
          "order_status_quote",
          "order_status_approved",
          "order_status_in_production",
          "order_status_completed",
          "order_status_delivered",
        ],
      },
      customer_name: {
        type: "string",
        description: "Customer name for the email",
      },
      design_name: {
        type: "string",
        description: "Design name (for proof/approval/revision emails)",
      },
      version: {
        type: "string",
        description: "Design version label (for proof emails)",
      },
      order_number: {
        type: "string",
        description: "Order number (for order status emails)",
      },
    },
    required: ["template_type", "customer_name"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const templateType = String(params.template_type ?? "");
    const customerName = String(params.customer_name ?? "");

    const template = await getTemplate(templateType as any);
    if (!template) {
      return `No email template found for type "${templateType}". Available types: proof_request, approval_confirmed, revision_request, order_status_quote, order_status_approved, order_status_in_production, order_status_completed, order_status_delivered.`;
    }

    // Build variable map
    const vars: Record<string, string> = {
      customer_name: customerName,
    };
    if (params.design_name) vars.design_name = String(params.design_name);
    if (params.version) vars.version = String(params.version);
    if (params.order_number) vars.order_number = String(params.order_number);

    // Build business signature
    try {
      const bizName = (await settingsRepo.get("business_name")) || "";
      const bizEmail = (await settingsRepo.get("business_email")) || "";
      const bizPhone = (await settingsRepo.get("business_phone")) || "";
      vars.business_signature = buildSignature({
        business_name: bizName,
        business_email: bizEmail,
        business_phone: bizPhone,
      });
    } catch {
      vars.business_signature = "";
    }

    const subject = interpolate(template.subject_template, vars);
    const body = interpolate(template.body_template, vars);

    const smtpReady = await isSmtpConfigured();
    const header = smtpReady
      ? "EMAIL DRAFT (SMTP configured — ready to send)"
      : "EMAIL DRAFT (SMTP not configured — will open mail client)";
    return `${header}\n\nSubject: ${subject}\n\n${body}`;
  },
};

export default draftEmail;
