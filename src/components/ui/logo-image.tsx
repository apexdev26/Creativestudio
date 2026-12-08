"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

export function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join("") || "?";
}

/**
 * Company/brand logo that falls back to the name's initials when the image can't be loaded
 * (missing file, revoked access, network error) instead of showing a broken-image icon.
 * With `hideOnError`, nothing is rendered on failure (for spots where the name is shown beside it).
 */
export function LogoImage({
  src,
  name,
  color,
  className,
  fallbackClassName,
  hideOnError = false,
}: {
  src: string;
  name: string;
  color?: string | null;
  className?: string;
  fallbackClassName?: string;
  hideOnError?: boolean;
}) {
  const [failed, setFailed] = React.useState(false);
  const ref = React.useRef<HTMLImageElement>(null);
  React.useEffect(() => {
    // A server-rendered <img> can fail before hydration attaches onError: detect that case on mount.
    const img = ref.current;
    setFailed(Boolean(img && img.complete && img.naturalWidth === 0));
  }, [src]);
  if (failed) {
    if (hideOnError) return null;
    return (
      <span
        className={cn("inline-flex shrink-0 items-center justify-center rounded-md bg-primary/12 text-xs font-semibold text-primary", className, fallbackClassName)}
        style={color ? { backgroundColor: `${color}22`, color } : undefined}
        aria-hidden
      >
        {initialsOf(name)}
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} src={src} alt="" className={className} onError={() => setFailed(true)} />;
}
