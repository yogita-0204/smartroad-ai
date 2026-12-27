"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BookOpenCheck,
  Compass,
  Cpu,
  FolderKanban,
  HardHat,
  ImageIcon,
  LayoutDashboard,
  Megaphone,
  Menu,
  UserCheck,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getAuthMe } from "@/lib/api";
import type { UserAccount } from "@/types/api";
import { Button } from "@/components/ui/button";

interface NavItem {
  href: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}

const WORKSPACE_NAV: NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    hint: "Summary & review queue",
    icon: LayoutDashboard,
  },
  {
    href: "/inspect/image",
    label: "Image Studio",
    hint: "Inspect road photos",
    icon: ImageIcon,
  },
  {
    href: "/report",
    label: "Report Hazard",
    hint: "Quick citizen intake",
    icon: Megaphone,
  },
  {
    href: "/track",
    label: "Track Repairs",
    hint: "Citizen ticket status",
    icon: Compass,
  },
  {
    href: "/crew",
    label: "Field Crew",
    hint: "Assigned repair jobs",
    icon: HardHat,
  },
  {
    href: "/inspect/video",
    label: "Video Workspace",
    hint: "Scan dashcam clips",
    icon: Video,
  },
  {
    href: "/guidance",
    label: "Maintenance AI",
    hint: "FHWA manual Q&A",
    icon: BookOpenCheck,
  },
];

const ARCHIVE_NAV: NavItem[] = [
  {
    href: "/inspections",
    label: "Inspections",
    hint: "History, filters & exports",
    icon: FolderKanban,
  },
  {
    href: "/system",
    label: "Model & KB",
    hint: "Calibration, manuals & SOPs",
    icon: Cpu,
  },
];

const PAGE_TITLES: Array<{ match: string; exact?: boolean; title: string }> = [
  { match: "/", exact: true, title: "Road Inspection Dashboard" },
  { match: "/inspect/image", title: "Image Inspection Studio" },
  { match: "/report", title: "Public Hazard Intake" },
  { match: "/track", title: "Citizen Repair Tracker" },
  { match: "/crew", title: "Field Crew Work Orders" },
  { match: "/login", title: "Role Access & Sign In" },
  { match: "/inspect/video", title: "Video Inspection Workspace" },
  { match: "/guidance", title: "Maintenance AI & Manuals" },
  { match: "/inspections", title: "Inspection Archive & Reports" },
  { match: "/system", title: "Model & Knowledge Base" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeUser, setActiveUser] = useState<UserAccount | null>(null);

  useEffect(() => {
    let active = true;
    async function loadUser() {
      try {
        const res = await getAuthMe();
        if (active) setActiveUser(res.user);
      } catch {
        // non-blocking
      }
    }
    void loadUser();
    const onAuthChanged = () => void loadUser();
    window.addEventListener("smartroad-auth-changed", onAuthChanged);
    return () => {
      active = false;
      window.removeEventListener("smartroad-auth-changed", onAuthChanged);
    };
  }, [pathname]);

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

  const currentPageTitle =
    PAGE_TITLES.find((item) =>
      item.exact ? pathname === item.match : pathname.startsWith(item.match)
    )?.title ?? "Road Inspection Console";

  const renderNavGroup = (items: NavItem[]) =>
    items.map((item) => {
      const active =
        item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
      const Icon = item.icon;
      return (
        <Link
          key={item.href}
          href={item.href}
          className={cn(
            "group flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]",
            active
              ? "bg-[#162234] text-[#f8fafc] border border-[#2a3f5f]"
              : "text-[#94a3b8] hover:bg-[#162234]/55 hover:text-[#f1f5f9] border border-transparent"
          )}
        >
          <Icon
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0 transition-colors",
              active
                ? "text-[#38bdf8]"
                : "text-[#64748b] group-hover:text-[#94a3b8]"
            )}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="leading-snug font-medium">{item.label}</div>
            <div className="truncate text-[11px] text-[#64748b]">{item.hint}</div>
          </div>
        </Link>
      );
    });

  const navContent = (
    <div className="flex h-full flex-col justify-between px-4 py-5">
      <div className="space-y-7">
        <Link href="/" className="flex items-center gap-3 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#38bdf8]/30 bg-[#38bdf8]/10 text-[#38bdf8]">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-[#f8fafc]">
              SmartRoad AI
            </div>
            <div className="text-[11px] text-[#94a3b8]">
              Road Maintenance Ops
            </div>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="space-y-6">
          <div className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[#64748b]">
              Workflows
            </div>
            {renderNavGroup(WORKSPACE_NAV)}
          </div>

          <div className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[#64748b]">
              Records & Setup
            </div>
            {renderNavGroup(ARCHIVE_NAV)}
          </div>
        </nav>
      </div>

      <div className="border-t border-[#1e2d44] px-2 pt-4 text-[11px] leading-relaxed text-[#64748b]">
        Human-verified decision support. AI flags candidate defects for engineer confirmation.
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#080d16] text-[#f1f5f9]">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-[#1e2d44] bg-[#0b121e] lg:block">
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
            className="fixed inset-0 bg-black/65"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-[#1e2d44] bg-[#0b121e]">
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

      {/* Main workspace */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#1e2d44] bg-[#080d16]/90 px-4 backdrop-blur sm:px-8">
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
            <span className="text-sm font-medium text-[#cbd5e1]">
              {currentPageTitle}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1e2d44] bg-[#0b121e] px-2.5 py-1 text-xs text-[#cbd5e1] transition-colors hover:border-[#38bdf8] hover:text-[#f8fafc]"
            >
              <UserCheck className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
              <span className="max-w-[140px] truncate">
                {activeUser ? `${activeUser.full_name} (${activeUser.role})` : "Sign In / Role"}
              </span>
            </Link>
            <Link
              href="/system"
              className="hidden items-center gap-2 rounded-md px-2.5 py-1 text-xs text-[#94a3b8] transition-colors hover:bg-[#162234] hover:text-[#f1f5f9] sm:inline-flex"
            >
              <span className="h-2 w-2 rounded-full bg-[#10b981]" aria-hidden="true" />
              Model &amp; Manuals Ready
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-7 sm:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
