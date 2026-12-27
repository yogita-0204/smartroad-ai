"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BookOpenCheck,
  Cpu,
  FolderKanban,
  ImageIcon,
  LayoutDashboard,
  Menu,
  ShieldCheck,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  milestone?: string;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/inspect/image", label: "Image Studio", icon: ImageIcon },
  { href: "/inspect/video", label: "Video Workspace", icon: Video },
  { href: "/guidance", label: "Maintenance AI", icon: BookOpenCheck },
  { href: "/inspections", label: "Inspections", icon: FolderKanban },
  { href: "/system", label: "Model & KB", icon: Cpu },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const navContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <Link href="/" className="flex items-center gap-2.5 px-2 py-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#38bdf8]/30 bg-[#38bdf8]/10 text-[#38bdf8]">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-[#f1f5f9]">
              SmartRoad AI
            </div>
            <div className="text-[11px] text-[#94a3b8]">
              Inspection Platform
            </div>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center justify-between rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]",
                  active
                    ? "bg-[#172334] font-medium text-[#f1f5f9] border border-[#324869]"
                    : "text-[#94a3b8] hover:bg-[#172334]/60 hover:text-[#f1f5f9] border border-transparent"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={cn(
                      "h-4 w-4",
                      active ? "text-[#38bdf8]" : "text-[#64748b]"
                    )}
                    aria-hidden="true"
                  />
                  {item.label}
                </span>
                {item.milestone && (
                  <span className="font-mono text-[10px] text-[#64748b]">
                    {item.milestone}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[#22324a] pt-4">
        <div className="rounded-md border border-[#22324a] bg-[#0b111b] p-3 text-xs text-[#94a3b8]">
          <div className="flex items-center gap-1.5 font-medium text-[#f1f5f9]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
            Decision-Support Scope
          </div>
          <p className="mt-1 leading-relaxed text-[11px] text-[#94a3b8]">
            AI predictions require human verification. Confidence scores do not
            represent engineering severity.
          </p>
        </div>
        <div className="px-1 text-[11px] text-[#64748b]">
          Internal ML UI: <span className="font-mono">localhost:8501</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0b111b] text-[#f1f5f9]">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-[#22324a] bg-[#111a28] lg:block">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-[#22324a] bg-[#111a28]">
            <div className="flex justify-end p-2">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="-mt-10 h-full">{navContent}</div>
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex min-h-screen flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#22324a] bg-[#0b111b]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="text-sm font-medium text-[#94a3b8]">
              Road Inspection & Maintenance Intelligence
            </span>
          </div>
          <Badge variant="info" className="hidden sm:inline-flex">
            Human-Verifiable Prototype
          </Badge>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
