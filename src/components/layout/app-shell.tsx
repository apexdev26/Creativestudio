"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Check,
  ChevronsUpDown,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { NavGroup } from "@/lib/navigation";
import { NAV_ICONS } from "./icons";
import { Avatar, Badge } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api-client";
import { BrandFooter, BrandLogo, useBranding } from "@/components/branding/branding";

export interface ShellProps {
  nav: NavGroup[];
  user: { name: string; email: string; roles: string[] };
  companies: { id: string; name: string; color: string | null; status: string }[];
  selectedCompanyId: string | null;
  unread: number;
  children: React.ReactNode;
}

function Sidebar({ nav, onNavigate }: { nav: NavGroup[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const brand = useBranding();
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center gap-2 px-4">
        <BrandLogo size={30} className="size-[30px]" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white" title={brand.appName}>
            {brand.appName}
          </p>
          <p className="truncate text-[11px] text-sidebar-muted" title={brand.companyName}>
            {brand.companyName}
          </p>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label="Primary">
        {nav.map((g) => (
          <div key={g.label} className="mt-4">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-muted">{g.label}</p>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((item) => {
                const Icon = NAV_ICONS[item.icon];
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors hover:bg-sidebar-accent hover:text-white",
                        active && "bg-sidebar-accent font-medium text-white",
                      )}
                    >
                      {Icon ? <Icon className="size-4 shrink-0 opacity-80" /> : null}
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.phase ? (
                        <span className="rounded bg-white/8 px-1.5 text-[10px] text-sidebar-muted" title={`Scheduled for Phase ${item.phase}`}>
                          P{item.phase}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = React.useState<string>("system");
  React.useEffect(() => {
    try {
      setTheme(localStorage.getItem("theme") ?? "system");
    } catch {}
  }, []);
  const apply = (t: string) => {
    setTheme(t);
    try {
      localStorage.setItem("theme", t);
    } catch {}
    const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  };
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent" aria-label="Theme">
        <Icon className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        {[
          ["light", "Light", Sun],
          ["dark", "Dark", Moon],
          ["system", "System", Monitor],
        ].map(([k, label, I]) => {
          const C = I as typeof Sun;
          return (
            <DropdownMenuItem key={k as string} onSelect={() => apply(k as string)}>
              <C /> {label as string} {theme === k ? <Check className="ml-auto" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CompanySwitcher({ companies, selectedCompanyId }: Pick<ShellProps, "companies" | "selectedCompanyId">) {
  const router = useRouter();
  const selected = companies.find((c) => c.id === selectedCompanyId) ?? null;
  const choose = async (id: string | null) => {
    await api("/api/preferences/company", { method: "POST", body: { companyId: id } });
    router.refresh();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-9 max-w-56 items-center gap-2 rounded-md border bg-card px-2.5 text-sm hover:bg-accent">
        <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: selected?.color ?? "var(--primary)" }} aria-hidden />
        <span className="truncate">{selected ? selected.name : "All companies"}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
        <DropdownMenuLabel>Company context</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => choose(null)}>
          All companies {!selected ? <Check className="ml-auto" /> : null}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {companies.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">No companies yet</p> : null}
        {companies.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => choose(c.id)}>
            <span className="size-2 rounded-full" style={{ backgroundColor: c.color ?? "var(--muted-foreground)" }} aria-hidden />
            <span className="truncate">{c.name}</span>
            {c.status === "inactive" ? <Badge variant="outline">inactive</Badge> : null}
            {selected?.id === c.id ? <Check className="ml-auto" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SearchResult = { companies: { id: string; name: string; industry: string | null; href: string }[]; members: { id: string; name: string; email: string; href: string }[] };

function GlobalSearch() {
  const [q, setQ] = React.useState("");
  const [res, setRes] = React.useState<SearchResult | null>(null);
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  React.useEffect(() => {
    if (q.trim().length < 2) {
      setRes(null);
      return;
    }
    const t = setTimeout(() => {
      api<SearchResult>(`/api/search?q=${encodeURIComponent(q)}`).then(setRes).catch(() => setRes(null));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const items = [
    ...(res?.companies.map((c) => ({ key: `c${c.id}`, label: c.name, sub: c.industry ?? "Company", href: c.href })) ?? []),
    ...(res?.members.map((m) => ({ key: `m${m.id}`, label: m.name, sub: m.email, href: m.href })) ?? []),
  ];
  return (
    <div className="relative w-full max-w-sm">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && items[0]) {
            router.push(items[0].href);
            setOpen(false);
          }
        }}
        placeholder="Search companies, members…"
        aria-label="Search"
        className="h-9 w-full rounded-md border bg-card pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {open && q.trim().length >= 2 ? (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border bg-popover shadow-lg">
          {items.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{res ? "No results" : "Searching…"}</p>
          ) : (
            items.map((i) => (
              <Link key={i.key} href={i.href} className="flex flex-col px-3 py-2 text-sm hover:bg-accent" onClick={() => setOpen(false)}>
                <span>{i.label}</span>
                <span className="text-xs text-muted-foreground">{i.sub}</span>
              </Link>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({ nav, user, companies, selectedCompanyId, unread, children }: ShellProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const router = useRouter();
  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.push("/login");
    router.refresh();
  };
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 lg:block">
        <Sidebar nav={nav} />
      </aside>
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 shadow-xl">
            <button className="absolute right-2 top-3 z-10 rounded p-1 text-sidebar-foreground" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
              <X className="size-5" />
            </button>
            <Sidebar nav={nav} onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-5">
          <button className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </button>
          <CompanySwitcher companies={companies} selectedCompanyId={selectedCompanyId} />
          <div className="hidden flex-1 justify-center md:flex">
            <GlobalSearch />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Link href="/notifications" className="relative inline-flex size-9 items-center justify-center rounded-md hover:bg-accent" aria-label={`Notifications (${unread} unread)`}>
              <Bell className="size-4" />
              {unread > 0 ? (
                <span className="absolute right-1 top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-white">
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : null}
            </Link>
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger className="ml-1 flex items-center gap-2 rounded-md p-1 hover:bg-accent" aria-label="Account menu">
                <Avatar name={user.name} className="size-7 rounded-full" />
                <span className="hidden max-w-32 truncate text-sm sm:inline">{user.name}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="flex flex-col">
                  <span className="text-sm text-foreground">{user.name}</span>
                  <span className="truncate font-normal">{user.email}</span>
                  <span className="mt-1 font-normal">{user.roles.join(", ")}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push("/account/security")}>
                  <ShieldCheck /> Account security
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={logout}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6">{children}</main>
        <footer className="border-t px-4 py-3">
          <BrandFooter />
        </footer>
      </div>
    </div>
  );
}
