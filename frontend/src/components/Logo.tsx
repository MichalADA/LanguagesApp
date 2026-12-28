interface LogoProps {
  size?: number;
  /** Sam znak, bez napisu — do faviconu i wąskich miejsc. */
  markOnly?: boolean;
}

/** Szyld w miniaturze: malowana ramka i szeryfowe L. */
export function Logo({ size = 26, markOnly = false }: LogoProps) {
  return (
    <span className="logo" style={{ gap: Math.round(size * 0.38) }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <rect width="32" height="32" rx="5" fill="var(--burgundy-primary)" />
        <rect x="3" y="3" width="26" height="26" rx="2.5" stroke="var(--paint)" strokeWidth="1.4" opacity="0.8" />
        <path d="M9.5 8.5h8v2.6h-2v9.6h4.3v-3.2h2.9v6H9.5v-2.8h2v-9.6h-2z" fill="var(--paint)" />
      </svg>
      {!markOnly && (
        <span className="logo-word" style={{ fontSize: Math.round(size * 0.66) }}>
          Lexodromia
        </span>
      )}
    </span>
  );
}
