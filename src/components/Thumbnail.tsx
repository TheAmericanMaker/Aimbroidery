import { useState } from "react";
import { ImageIcon } from "lucide-react";

interface ThumbnailProps {
  src: string | null;
  alt?: string;
  size?: number;
  className?: string;
}

export function Thumbnail({ src, alt = "", size = 40, className = "" }: ThumbnailProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`bg-surface-alt border border-border rounded-md flex items-center justify-center shrink-0 ${className}`}
        style={{ width: size, height: size }}
      >
        <ImageIcon size={size * 0.45} className="text-text-muted" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={`rounded-md object-cover border border-border shrink-0 ${className}`}
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
    />
  );
}
