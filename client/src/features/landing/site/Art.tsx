import { memo, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * One of the site's drawings (an SVG string from `art.ts`). The drawings are fixed artwork, never owner text, so they are
 * set as markup; `memo` keeps React from touching them again on every render.
 */
export const Art = memo(function Art({
  svg,
  className,
  style,
}: {
  svg: string;
  className?: string;
  style?: CSSProperties;
}) {
  return <div className={className} style={style} dangerouslySetInnerHTML={{ __html: svg }} />;
});

/** A drawn plate from the shared symbols (`#d-dosa`, `#d-kaffi`...). */
export function Plate({ art, className, size }: { art: string; className?: string; size?: number }) {
  return (
    <svg className={className} aria-hidden="true" focusable="false" viewBox="0 0 300 300" width={size} height={size}>
      <use href={art} width="300" height="300" />
    </svg>
  );
}

/** A link that stays in the app for a page of this site, jumps for a #section and opens other sites in a new tab. */
export function SiteLink({
  href,
  className,
  children,
  onClick,
  testId,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  testId?: string;
}) {
  if (href.startsWith("/") && !href.startsWith("//")) {
    return (
      <Link className={className} to={href} onClick={onClick} data-testid={testId}>
        {children}
      </Link>
    );
  }
  const external = /^https?:\/\//.test(href);
  return (
    <a
      className={className}
      href={href}
      onClick={onClick}
      data-testid={testId}
      {...(external ? { target: "_blank", rel: "noopener" } : {})}
    >
      {children}
    </a>
  );
}

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function CameraIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" strokeWidth="2.2" {...STROKE}>
      <path d="M3 8H7L9 5H15L17 8H21V19H3Z" />
      <circle cx="12" cy="13" r="3.4" />
    </svg>
  );
}

export function PlayIcon({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="currentColor">
      <path d="M8 4.5L19.5 12L8 19.5Z" />
    </svg>
  );
}

export function PauseIcon({ size = 26 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="currentColor">
      <path d="M7 5H10.5V19H7ZM13.5 5H17V19H13.5Z" />
    </svg>
  );
}

export function StarIcon({ size = 16, color = "#f7c93e" }: { size?: number; color?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill={color}>
      <path d="M12 2L15 8.6L22 9.5L16.9 14.3L18.2 21.4L12 18L5.8 21.4L7.1 14.3L2 9.5L9 8.6Z" />
    </svg>
  );
}

export function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" strokeWidth="2.6" {...STROKE}>
      <path d={open ? "M6 6L18 18M18 6L6 18" : "M4 7H20M4 12H20M4 17H20"} />
    </svg>
  );
}

export function ArrowIcon({ back }: { back?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" strokeWidth="2.6" {...STROKE}>
      <path d={back ? "M15 5L8 12L15 19" : "M9 5L16 12L9 19"} />
    </svg>
  );
}
