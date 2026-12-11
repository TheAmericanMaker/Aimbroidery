/**
 * Request/response contracts the desktop app's optional hosted-companion
 * client uses (license activation, AI usage sync, customer-portal sync).
 * Only the types this repository's client code imports live here; the hosted
 * service keeps its own full contract set. See docs/HOSTED-BOUNDARY.md.
 *
 * RULE: Only put interface/type definitions here — no runtime code,
 * no imports from desktop-only or server-only packages.
 */

// ── License ─────────────────────────────────────────────────────────────────

export interface ActivateLicenseRequest {
  licenseKey: string;
  machineId: string;
  appVersion: string;
}

export interface ActivateLicenseResponse {
  token: string;
  /** Opaque plan identifier from the hosted service; not interpreted locally. */
  tier: string;
  expiresAt: string | null; // ISO 8601 or null for perpetual
  maxSeats: number;
  graceSeconds: number;
  features: string[];
}

export interface ValidateLicenseResponse {
  valid: boolean;
  /** Opaque plan identifier from the hosted service; not interpreted locally. */
  tier: string;
  expiresAt: string | null;
  renewedToken?: string;
}

export interface DeactivateLicenseRequest {
  machineId: string;
}

// ── AI Usage Tracking ──────────────────────────────────────────────────────

export type BudgetStatus =
  | "ok"
  | "warning_50"
  | "warning_75"
  | "warning_90"
  | "soft_cap"
  | "hard_cap";

export interface AIUsageResponse {
  month: string;
  used: number;
  budget: number;
  softCap: number;
  creditsBalance: number;
  status: BudgetStatus;
  costMicros: number;
  requestCount: number;
  history: AIUsageDayRow[];
}

export interface AIUsageDayRow {
  date: string;
  requests: number;
  tokens: number;
  costMicros: number;
}

// ── Customer Portal (cloud-hosted, token-based) ────────────────────────────

/** Customer-facing branding shown on token-gated portal pages. */
export interface CustomerPortalBranding {
  shop_name: string;
  logo_url: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  accent_color: string | null;
}

/** Order snapshot pushed from desktop to cloud for customer viewing. */
export interface CustomerPortalOrder {
  portal_token: string;
  token_expires_at: string | null;
  order_number: string;
  status: string;
  order_date: string | null;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  notes: string | null;
  total_price: number | null;
  rush: boolean;
  customer_name: string | null;
  customer_company: string | null;
  branding?: CustomerPortalBranding;
}

/** Proof snapshot pushed from desktop to cloud for customer approval. */
export interface CustomerPortalProof {
  portal_token: string;
  token_expires_at: string | null;
  approval_status: string;
  notes: string | null;
  version_number: number | null;
  version_notes: string | null;
  design_name: string;
  design_description: string | null;
  order_number: string | null;
  order_status: string | null;
  customer_name: string | null;
  proof_image_url: string | null;
  branding?: CustomerPortalBranding;
}

/** Invoice snapshot pushed from desktop to cloud for customer viewing. */
export interface CustomerPortalInvoice {
  portal_token: string;
  token_expires_at: string | null;
  invoice_number: string;
  status: string;
  issue_date: string | null;
  due_date: string | null;
  subtotal: number | null;
  tax_rate: number | null;
  tax_amount: number | null;
  total: number | null;
  notes: string | null;
  paid_date: string | null;
  customer_name: string | null;
  customer_company: string | null;
  customer_email: string | null;
  branding?: CustomerPortalBranding;
}

/** Proof response from a customer (approve/reject) awaiting desktop pickup. */
export interface CustomerPortalProofResponse {
  portal_token: string;
  approval_status: "approved" | "rejected";
  response_notes: string | null;
  responded_at: string;
}
