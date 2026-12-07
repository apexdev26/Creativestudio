import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import "./globals.css";
import { getInstallationBranding } from "@/server/modules/branding/service";
import { BrandingProvider } from "@/components/branding/branding";

/** Title, description and browser icon follow the branding set by the Super Administrator. */
export async function generateMetadata(): Promise<Metadata> {
  const b = await getInstallationBranding();
  return {
    title: { default: b.appName, template: `%s · ${b.appName}` },
    description: `${b.appName} — multi-company Meta Ads management and AI creative automation`,
    robots: { index: false, follow: false },
    icons: { icon: b.logoUrl, apple: b.logoUrl },
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Applies the saved theme before first paint to avoid a light/dark flash.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');var d=t==='dark'||((!t||t==='system')&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d)}catch(e){}})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Per-request CSP nonce from src/proxy.ts (reading headers() also keeps every page dynamically rendered,
  // which nonce-based CSP requires).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const branding = { ...(await getInstallationBranding()), year: new Date().getUTCFullYear() };
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen font-sans">
        <Script id="theme-init" strategy="beforeInteractive" nonce={nonce}>
          {themeScript}
        </Script>
        <BrandingProvider value={branding}>{children}</BrandingProvider>
      </body>
    </html>
  );
}
