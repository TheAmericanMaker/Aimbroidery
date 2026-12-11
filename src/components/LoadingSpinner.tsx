import { Loader2 } from "lucide-react";

interface LoadingSpinnerProps {
  message?: string;
}

export default function LoadingSpinner({ message = "Loading..." }: LoadingSpinnerProps) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-text-muted">
      <Loader2 size={32} className="animate-spin mb-3" />
      <p className="text-sm">{message}</p>
    </div>
  );
}
