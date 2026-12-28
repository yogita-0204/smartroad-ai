"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, MotionConfig } from "framer-motion";
import {
  BookOpenCheck,
  Compass,
  Cpu,
  FolderKanban,
  HardHat,
  ImageIcon,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  UserCheck,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getAuthMe, getHealth, logoutUser } from "@/lib/api";
import { formatRoleLabel } from "@/lib/vision-helpers";
import type { UserAccount } from "@/types/api";
import { LoginClient } from "@/components/auth/LoginClient";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/button";

function RoadBrandMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-4 w-4 text-[#f59e0b]"
    >
      <path
        d="M5 20L9 4M19 20L15 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M12 6V9M12 12V15M12 18V20"
        stroke="#fbbf24"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface NavItem {
  href: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}

const CITIZEN_NAV: NavItem[] = [
  {
    href: "/report",
    label: "Report Hazard",
    hint: "Upload road photo",
    icon: Megaphone,
  },
  {
    href: "/track",
    label: "My Complaints",
    hint: "Track status & repair proof",
    icon: Compass,
  },
];

const CREW_NAV: NavItem[] = [
  {
    href: "/crew",
    label: "Assigned Jobs",
    hint: "Upload completed repair photos",
    icon: HardHat,
  },
];

const OFFICER_WORKSPACE_NAV: NavItem[] = [
  {
    href: "/",
    label: "Overview",
    hint: "Operations & priority streets",
    icon: LayoutDashboard,
  },
  {
    href: "/inspect/image",
    label: "Photo Inspection",
    hint: "Check uploaded road photos",
    icon: ImageIcon,
  },
  {
    href: "/inspect/video",
    label: "Survey Video",
    hint: "Scan dashcam footage",
    icon: Video,
  },
  {
    href: "/guidance",
    label: "Repair Guide",
    hint: "Road maintenance manuals",
    icon: BookOpenCheck,
  },
];

const OFFICER_ARCHIVE_NAV: NavItem[] = [
  {
    href: "/inspections",
    label: "Repair Tickets",
    hint: "History, filters & reports",
    icon: FolderKanban,
  },
  {
    href: "/crew",
    label: "Crew Dispatch",
    hint: "Assigned field work orders",
    icon: HardHat,
  },
  {
    href: "/system",
    label: "System & Library",
    hint: "Service health & manuals",
    icon: Cpu,
  },
];

const PAGE_TITLES: Array<{ match: string; exact?: boolean; title: string }> = [
  { match: "/", exact: true, title: "Municipal Road Operations" },
  { match: "/inspect/image", title: "Road Photo Inspection" },
  { match: "/report", title: "Citizen Hazard Report" },
  { match: "/track", title: "My Road Complaints" },
  { match: "/crew", title: "Field Crew Work Orders" },
  { match: "/login", title: "Sign In" },
  { match: "/inspect/video", title: "Road Video Inspection" },
  { match: "/guidance", title: "Road Repair Guide" },
  { match: "/inspections", title: "Repair Tickets & Reports" },
  { match: "/system", title: "System & Manual Library" },
];

function isRouteAllowedForRole(pathname: string, role: string): boolean {
  if (pathname.startsWith("/login")) return true;
  if (role === "citizen") {
    return pathname.startsWith("/report") || pathname.startsWith("/track");
  }
  if (role === "field_crew") {
    return pathname.startsWith("/crew") || pathname.startsWith("/inspections/");
  }
  if (role === "municipal_officer") {
    return !pathname.startsWith("/report");
  }
  return false;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeUser, setActiveUser] = useState<UserAccount | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [backendReady, setBackendReady] = useState<boolean | null>(null);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    async function loadUser() {
      try {
        const res = await getAuthMe();
        if (active) setActiveUser(res.user);
      } catch {
        if (active) setActiveUser(null);
      } finally {
        if (active) setAuthLoaded(true);
      }
    }
    async function loadSysHealth() {
      try {
        const h = await getHealth();
        if (active) setBackendReady(Boolean(h.status === "ok" && h.weights_ready));
      } catch {
        if (active) setBackendReady(false);
      }
    }
    void loadUser();
    void loadSysHealth();
    const onAuthChanged = () => {
      void loadUser();
    };
    window.addEventListener("smartroad-auth-changed", onAuthChanged);
    return () => {
      active = false;
      window.removeEventListener("smartroad-auth-changed", onAuthChanged);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  async function handleSignOut() {
    try {
      await logoutUser();
    } catch {
      // clear client session state cleanly even if cookie was already cleared
    } finally {
      setActiveUser(null);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
      window.location.assign("/login");
    }
  }

  const currentPageTitle =
    PAGE_TITLES.find((item) =>
      item.exact ? pathname === item.match : pathname.startsWith(item.match)
    )?.title ?? "SmartRoad AI";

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
            "group relative flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]",
            active
              ? "text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/65 hover:text-[var(--text-primary)]"
          )}
        >
          {active && (
            <motion.span
              layoutId="sidebar-nav-active"
              transition={{ type: "spring", duration: 0.35, bounce: 0 }}
              className="absolute inset-0 -z-10 rounded-lg border border-[#f59e0b]/40 bg-[var(--accent-soft)]"
            />
          )}
          <Icon
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0 transition-colors",
              active
                ? "text-[var(--accent-text)]"
                : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
            )}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="leading-snug font-medium">{item.label}</div>
            <div className="truncate text-[11px] text-[var(--text-muted)]">{item.hint}</div>
          </div>
        </Link>
      );
    });

  // Unauthenticated state or /login route: show clean Role Gateway without leaking internal sidebar or municipal tables
  if (!authLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)]">
        Loading SmartRoad AI workspace...
      </div>
    );
  }

  if (!activeUser || pathname.startsWith("/login")) {
    return (
      <MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.35, bounce: 0 }}>
        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
          <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur">
            <div className="h-[2px] w-full road-stripe-trim opacity-85" aria-hidden="true" />
            <div className="flex h-14 items-center justify-between px-4 sm:px-8">
              <Link href="/login" className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#f59e0b]/40 bg-[var(--accent-soft)]">
                  <RoadBrandMark />
                </span>
                <span className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  SmartRoad AI
                </span>
              </Link>
              <div className="flex items-center gap-3">
                <span className="hidden text-xs text-[var(--text-secondary)] sm:inline">
                  Road Maintenance &amp; Citizen Service
                </span>
                <ThemeToggle />
              </div>
            </div>
          </header>
          <main className="mx-auto w-full max-w-[1200px] px-4 py-7 sm:px-8">
            <LoginClient />
          </main>
        </div>
      </MotionConfig>
    );
  }

  const role = activeUser.role;
  const routeAllowed = isRouteAllowedForRole(pathname, role);

  const navContent = (
    <div className="flex h-full flex-col justify-between overflow-y-auto px-4 py-5">
      <div className="space-y-7">
        <Link
          href={role === "citizen" ? "/report" : role === "field_crew" ? "/crew" : "/"}
          className="flex items-center gap-3 px-2"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/12">
            <RoadBrandMark />
          </div>
          <div>
            <div className="font-display text-sm font-semibold tracking-tight text-[var(--text-primary)]">
              SmartRoad AI
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {role === "citizen"
                ? "Citizen Portal"
                : role === "field_crew"
                ? "Field Crew Portal"
                : "Municipal PWD Ops"}
            </div>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="space-y-6">
          {role === "citizen" && (
            <div className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                Citizen Services
              </div>
              {renderNavGroup(CITIZEN_NAV)}
            </div>
          )}

          {role === "field_crew" && (
            <div className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                Field Operations
              </div>
              {renderNavGroup(CREW_NAV)}
            </div>
          )}

          {role === "municipal_officer" && (
            <>
              <div className="space-y-1">
                <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                  Municipal Workflows
                </div>
                {renderNavGroup(OFFICER_WORKSPACE_NAV)}
              </div>
              <div className="space-y-1">
                <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                  Records &amp; Dispatch
                </div>
                {renderNavGroup(OFFICER_ARCHIVE_NAV)}
              </div>
            </>
          )}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[var(--border-subtle)] px-2 pt-4">
        <div className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          {role === "citizen"
            ? "Privacy-protected hazard reporting & repair tracking."
            : role === "field_crew"
            ? "Assigned gang tasks & proof verification."
            : "Human-verified municipal decision support."}
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-solid)] hover:text-[var(--text-primary)]"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign Out / Switch Role
        </button>
      </div>
    </div>
  );

  const fallbackHref = role === "citizen" ? "/report" : role === "field_crew" ? "/crew" : "/";
  const fallbackLabel =
    role === "citizen"
      ? "Go to Report Hazard"
      : role === "field_crew"
      ? "Go to Assigned Jobs"
      : "Go to Municipal Dashboard";

  return (
    <MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.35, bounce: 0 }}>
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:block">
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
              className="fixed inset-0 bg-black/55 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <aside className="relative z-10 flex w-64 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <div className="flex justify-end border-b border-[var(--border-subtle)] p-2">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close navigation menu"
                  onClick={() => setMobileOpen(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="min-h-0 flex-1">{navContent}</div>
            </aside>
          </div>
        )}

        {/* Main workspace */}
        <div className="flex min-h-screen flex-col lg:pl-64">
          <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur">
            <div className="h-[2px] w-full road-stripe-trim opacity-85" aria-hidden="true" />
            <div className="flex h-14 items-center justify-between px-4 sm:px-8">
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
                <span className="font-display text-sm font-medium text-[var(--text-primary)]">
                  {currentPageTitle}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <ThemeToggle />
                <Link
                  href="/login"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--accent-solid)]"
                >
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                  <span className="max-w-[160px] truncate">{activeUser.full_name}</span>
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                    {formatRoleLabel(activeUser.role)}
                  </span>
                </Link>
                {role === "municipal_officer" && (
                  <Link
                    href="/system"
                    className="hidden items-center gap-2 rounded-md px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] sm:inline-flex"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        backendReady === true
                          ? "bg-emerald-500"
                          : backendReady === false
                            ? "bg-amber-500"
                            : "bg-zinc-400"
                      }`}
                      aria-hidden="true"
                    />
                    System Status
                  </Link>
                )}
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-7 sm:px-8 lg:py-8">
            {routeAllowed ? (
              <motion.div
                key={pathname}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
              >
                {children}
              </motion.div>
            ) : (
            <div className="mx-auto max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[var(--accent-text)]">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                Portal Restricted for {formatRoleLabel(activeUser.role)}
              </h1>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                You are signed in as <strong>{activeUser.full_name}</strong> ({formatRoleLabel(activeUser.role)}). Only features and records meant for your role are shown here.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                <Link
                  href={fallbackHref}
                  className="inline-flex items-center rounded-md bg-[#f59e0b] px-4 py-2 text-xs font-medium text-[#0c0d0f] hover:bg-[#fbbf24]"
                >
                  {fallbackLabel}
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-solid)]"
                >
                  Switch Role / Account
                </Link>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
    </MotionConfig>
  );
}
