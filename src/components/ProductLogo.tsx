interface ProductLogoProps {
  size?: number;
  className?: string;
}

export function ProductLogo({ size = 28, className = "" }: ProductLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      {/* Hardhat - brim */}
      <ellipse cx="32" cy="20" rx="18" ry="4" fill="#F59E0B" />
      {/* Hardhat - dome */}
      <path
        d="M18 20 C18 20 20 8 32 8 C44 8 46 20 46 20"
        fill="#F59E0B"
      />
      {/* Hardhat - highlight stripe */}
      <path
        d="M22 18 C22 18 24 11 32 11 C40 11 42 18 42 18"
        fill="#FBBF24"
        opacity="0.6"
      />

      {/* Bobbin - top flange */}
      <ellipse cx="32" cy="26" rx="14" ry="4" fill="#E2E8F0" />
      {/* Bobbin - barrel/body */}
      <rect x="24" y="26" width="16" height="20" fill="#CBD5E1" />
      {/* Bobbin - thread wraps */}
      <rect x="24" y="29" width="16" height="14" rx="2" fill="#818CF8" />
      {/* Thread wrap highlight lines */}
      <line x1="24" y1="32" x2="40" y2="32" stroke="#6366F1" strokeWidth="0.8" opacity="0.5" />
      <line x1="24" y1="35" x2="40" y2="35" stroke="#6366F1" strokeWidth="0.8" opacity="0.5" />
      <line x1="24" y1="38" x2="40" y2="38" stroke="#6366F1" strokeWidth="0.8" opacity="0.5" />
      <line x1="24" y1="41" x2="40" y2="41" stroke="#6366F1" strokeWidth="0.8" opacity="0.5" />
      {/* Bobbin - bottom flange */}
      <ellipse cx="32" cy="46" rx="14" ry="4" fill="#E2E8F0" />
      {/* Bobbin - center hole (top) */}
      <ellipse cx="32" cy="26" rx="4" ry="1.5" fill="#94A3B8" />

      {/* Trailing thread */}
      <path
        d="M40 36 C44 34 50 38 48 44 C46 50 52 54 56 52"
        stroke="#818CF8"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
