"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  CheckSquare,
  Globe,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { checkApiHealth, listProposals } from "@/lib/api";

export function NavBar() {
  const pathname = usePathname();
  const [apiMode, setApiMode] = useState<"checking" | "live" | "demo">(
    "checking",
  );
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    async function refreshStatus() {
      const health = await checkApiHealth();
      if (!active) return;
      setApiMode(health.demoMode ? "demo" : "live");
      try {
        const pending = await listProposals("PENDING_APPROVAL");
        if (active) setPendingCount(pending.length);
      } catch {
        // Ignore transient polling error
      }
    }
    void refreshStatus();
    const timer = setInterval(() => void refreshStatus(), 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [pathname]);

  const navItems = [
    { href: "/", label: "Scan Repo", icon: Globe },
    { href: "/workbench", label: "Demo Workbench", icon: Terminal },
    { href: "/approvals", label: "Approval Queue", icon: CheckSquare, badge: pendingCount },
    { href: "/metrics", label: "Eval & Cost", icon: BarChart3 },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-black/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5 text-zinc-100">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-400">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="text-base font-semibold tracking-tight">
              SentinelOps
            </span>
            <span className="hidden rounded border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 font-mono text-[11px] text-orange-300 sm:inline-block">
              Local + Cloud Hybrid
            </span>
          </Link>

          <nav className="flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === "/"
                  ? pathname === "/" || pathname.startsWith("/scan")
                  : item.href === "/workbench"
                    ? pathname.startsWith("/workbench") || pathname.startsWith("/runs/")
                    : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "border border-sky-500/40 bg-sky-500/15 text-sky-300"
                      : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="rounded-full bg-orange-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-orange-300">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs">
          <Activity
            className={`h-3.5 w-3.5 ${
              apiMode === "live"
                ? "text-sky-400"
                : apiMode === "demo"
                  ? "text-orange-400"
                  : "text-zinc-400"
            }`}
          />
          <span className="font-mono text-zinc-300">
            {apiMode === "live"
              ? "API Live"
              : apiMode === "demo"
                ? "Hosted Scanner + Demo"
                : "Checking..."}
          </span>
        </div>
      </div>
    </header>
  );
}
