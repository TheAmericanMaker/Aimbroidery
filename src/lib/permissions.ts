/**
 * Role-based access control for Aimbroidery.
 *
 * Three roles with cascading permissions:
 *   Owner > Manager > Operator
 */

export type UserRole = "owner" | "manager" | "operator";

export type Action =
  | "view_orders"
  | "create_orders"
  | "edit_orders"
  | "delete_orders"
  | "view_invoices"
  | "create_invoices"
  | "edit_invoices"
  | "view_reports"
  | "manage_users"
  | "change_settings"
  | "view_customers"
  | "create_customers"
  | "edit_customers"
  | "view_designs"
  | "create_designs"
  | "edit_designs"
  | "manage_production"
  | "manage_inventory";

const ROLE_PERMISSIONS: Record<UserRole, Set<Action>> = {
  operator: new Set<Action>([
    "view_orders",
    "create_orders",
    "edit_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "manage_production",
    "manage_inventory",
  ]),
  manager: new Set<Action>([
    "view_orders",
    "create_orders",
    "edit_orders",
    "delete_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "create_invoices",
    "edit_invoices",
    "view_reports",
    "manage_production",
    "manage_inventory",
  ]),
  owner: new Set<Action>([
    "view_orders",
    "create_orders",
    "edit_orders",
    "delete_orders",
    "view_customers",
    "create_customers",
    "edit_customers",
    "view_designs",
    "create_designs",
    "edit_designs",
    "view_invoices",
    "create_invoices",
    "edit_invoices",
    "view_reports",
    "manage_users",
    "change_settings",
    "manage_production",
    "manage_inventory",
  ]),
};

export function canAccess(role: UserRole, action: Action): boolean {
  return ROLE_PERMISSIONS[role]?.has(action) ?? false;
}

export function getAllowedActions(role: UserRole): Action[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}
