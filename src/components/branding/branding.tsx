"use client";
import * as React from "react";
import { DEFAULT_BRANDING, copyrightLine, type Branding } from "@/lib/branding";
import { cn } from "@/lib/utils";

const BrandingContext = React.createContext<Branding>(DEFAULT_BRANDING);

export function BrandingProvider({ value, children }: { value: Branding; children: React.ReactNode }) {
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding() {
  return React.useContext(BrandingContext);
}

/** Brand logo image (custom upload or default). */
export function BrandLogo({ className, size = 32 }: { className?: string; size?: number }) {
  const b = useBranding();
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={b.logoUrl} alt={`${b.appName} logo`} width={size} height={size} className={cn("shrink-0 rounded-md object-cover", className)} />
  );
}

/** "© <year> <company>. <copyright text>" */
export function BrandFooter({ className }: { className?: string }) {
  const b = useBranding();
  // The year comes from the server render (see layout), so server and browser output match.
  return <p className={cn("text-center text-[11px] text-muted-foreground", className)}>{copyrightLine(b, b.year)}</p>;
}
