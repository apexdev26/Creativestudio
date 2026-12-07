import { getInstallationBranding } from "@/server/modules/branding/service";
import { BrandFooter } from "@/components/branding/branding";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const b = await getInstallationBranding();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--accent),transparent_60%)] px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={b.logoUrl} alt={`${b.appName} logo`} width={88} height={88} className="size-22 rounded-2xl object-cover shadow-sm" />
          <span className="text-center text-lg font-semibold tracking-tight">{b.appName}</span>
        </div>
        {children}
      </div>
      <BrandFooter className="mt-8" />
    </div>
  );
}
