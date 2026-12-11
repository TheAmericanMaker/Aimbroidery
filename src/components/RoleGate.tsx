import type { ReactNode } from "react";
import { useAppStore } from "../lib/store";
import { canAccess, type Action } from "../lib/permissions";

interface RoleGateProps {
  action: Action;
  children: ReactNode;
  fallback?: ReactNode;
}

/**
 * Conditionally renders children based on the current user's role permissions.
 * If the user doesn't have access, renders the fallback (or nothing).
 */
export function RoleGate({ action, children, fallback = null }: RoleGateProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const role = currentUser?.role ?? "operator";

  if (canAccess(role, action)) {
    return <>{children}</>;
  }

  return <>{fallback}</>;
}
