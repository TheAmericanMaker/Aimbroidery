import { Link } from "react-router-dom";
import { Inbox } from "lucide-react";

interface EmptyStateProps {
  icon?: React.ElementType;
  title: string;
  description?: string;
  /** Alias for description — convenient for short single-line messages */
  message?: string;
  actionLabel?: string;
  actionTo?: string;
}

export default function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  message,
  actionLabel,
  actionTo,
}: EmptyStateProps) {
  const desc = description || message;
  return (
    <div className="px-4 py-12 text-center text-text-muted">
      <Icon size={36} className="mx-auto mb-3 opacity-40" />
      <p className="mb-1 font-medium">{title}</p>
      {desc && <p className="text-sm mb-3">{desc}</p>}
      {actionLabel && actionTo && (
        <Link to={actionTo} className="text-primary hover:text-primary-hover text-sm">
          {actionLabel}
        </Link>
      )}
    </div>
  );
}
