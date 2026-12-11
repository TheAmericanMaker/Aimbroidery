// Centralized status badge color mappings using themed CSS variables.
// These adapt automatically to light/dark mode via the CSS custom properties in App.css.

export const orderStatusColors: Record<string, string> = {
  quote: "bg-status-gray-bg text-status-gray-text",
  approved: "bg-status-blue-bg text-status-blue-text",
  in_production: "bg-status-yellow-bg text-status-yellow-text",
  completed: "bg-status-green-bg text-status-green-text",
  delivered: "bg-status-green-strong-bg text-status-green-strong-text",
  cancelled: "bg-status-red-bg text-status-red-text",
};

export const designStatusColors: Record<string, string> = {
  draft: "bg-status-gray-bg text-status-gray-text",
  in_revision: "bg-status-yellow-bg text-status-yellow-text",
  approved: "bg-status-blue-bg text-status-blue-text",
  production_ready: "bg-status-green-bg text-status-green-text",
};

export const invoiceStatusColors: Record<string, string> = {
  draft: "bg-status-gray-bg text-status-gray-text",
  sent: "bg-status-blue-bg text-status-blue-text",
  paid: "bg-status-green-bg text-status-green-text",
  overdue: "bg-status-red-bg text-status-red-text",
  cancelled: "bg-status-muted-bg text-status-muted-text",
};

export const approvalStatusColors: Record<string, string> = {
  pending_review: "bg-status-yellow-bg text-status-yellow-text",
  revision_requested: "bg-status-orange-bg text-status-orange-text",
  approved: "bg-status-green-bg text-status-green-text",
  rejected: "bg-status-red-bg text-status-red-text",
};
