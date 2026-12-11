import Link from "next/link";

export function KiteGlyph({
  className = "",
  width = 28,
  height = 22,
  fill = "currentColor",
}: {
  className?: string;
  width?: number;
  height?: number;
  fill?: string;
}) {
  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox="0 0 28 22"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 6.5C7.5 1.5 16.5 1.2 25.5 4.2C20.2 6.2 15.2 7.8 9.5 8.5C6.2 8.9 3.6 8.1 2 6.5Z"
        fill={fill}
      />
      <path
        d="M5.5 11.2C11.2 8.2 19.2 8.2 26.5 10.6C21.8 12.6 16.5 13.8 11.2 13.8C8.4 13.8 6.6 12.8 5.5 11.2Z"
        fill={fill}
      />
      <path
        d="M8.5 15.2C11.8 14.4 16.2 14.8 19.5 16.5C17.2 19.4 12.8 20.8 9.2 19.6C7.6 19.1 7.1 16.8 8.5 15.2Z"
        fill={fill}
      />
    </svg>
  );
}
export function Brand() {
  return (
    <Link href="/" className="kite-brand" aria-label="Kite home">
      <KiteGlyph />
      <span>Kite</span>
    </Link>
  );
}
export function OrbitArt({ variant = 0 }: { variant?: number }) {
  return (
    <svg
      className={`orbit-art orbit-${variant}`}
      viewBox="0 0 360 250"
      fill="none"
      aria-hidden="true"
    >
      <g transform="translate(180 125)">
        <ellipse rx="118" ry="47" transform="rotate(-32)" />
        <ellipse rx="118" ry="47" transform="rotate(32)" />
        <ellipse rx="118" ry="47" transform="rotate(90)" />
        <circle r="68" />
        <path className="orbit-core" d="M0 -58L51 -9L0 57L-51 -9Z" />
        <path d="M0 -58V57M-51 -9H51" />
        <circle className="orbit-dot" cx="100" cy="-61" r="7" />
        <circle className="orbit-dot" cx="-73" cy="-87" r="4" />
        <circle className="orbit-dot" cx="8" cy="116" r="5" />
      </g>
    </svg>
  );
}
