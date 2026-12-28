"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  HardHat,
  LogOut,
  Megaphone,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { getAuthMe, loginUser, logoutUser, registerCitizen } from "@/lib/api";
import { formatRoleLabel } from "@/lib/vision-helpers";
import type { UserAccount } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RoadCorridorHero } from "@/components/ui/RoadCorridorHero";

type PortalRole = "citizen" | "municipal_officer" | "field_crew";

interface RolePortalMeta {
  role: PortalRole;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  features: string[];
  demoName: string;
  demoContact: string;
  demoPass: string;
  dest: string;
}

const SHOW_DEMO_LOGIN = process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN !== "false";

const PORTALS: RolePortalMeta[] = [
  {
    role: "citizen",
    title: "Citizen Complaint Portal",
    subtitle: "Report potholes and track repair progress",
    icon: Megaphone,
    features: [
      "Upload a road photo with automatic face & plate privacy blur",
      "Combine nearby reports for the same street spot automatically",
      "Follow your ticket status and see before-and-after repair photos",
    ],
    demoName: "Asha Citizen",
    demoContact: "citizen@smartroad.local",
    demoPass: "citizen123",
    dest: "/report",
  },
  {
    role: "municipal_officer",
    title: "Municipal Engineer Portal",
    subtitle: "Manage road inspections, crew schedules & repair plans",
    icon: Building2,
    features: [
      "Review reported potholes, road cracks & priority streets",
      "Look up approved maintenance standards & plan repair budgets",
      "Assign repair gangs and approve finished work photos",
    ],
    demoName: "Meera Officer (PWD)",
    demoContact: "officer@smartroad.local",
    demoPass: "officer123",
    dest: "/",
  },
  {
    role: "field_crew",
    title: "Field Crew Portal",
    subtitle: "View assigned road jobs & upload completion photos",
    icon: HardHat,
    features: [
      "See road repair jobs assigned to your crew",
      "Check road depth, materials & safety notes before heading out",
      "Upload finished repair photos from the site for sign-off",
    ],
    demoName: "Suresh Gang-B Crew",
    demoContact: "crew@smartroad.local",
    demoPass: "crew123",
    dest: "/crew",
  },
];

export function LoginClient() {
  const router = useRouter();
  const [selectedPortal, setSelectedPortal] = useState<PortalRole>("citizen");
  const [citizenMode, setCitizenMode] = useState<"login" | "register">("login");
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  const [fullName, setFullName] = useState("");
  const [contactId, setContactId] = useState("");
  const [password, setPassword] = useState("");
  const [wardCode, setWardCode] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMeta = PORTALS.find((p) => p.role === selectedPortal) ?? PORTALS[0];

  useEffect(() => {
    void (async () => {
      try {
        const res = await getAuthMe();
        setCurrentUser(res.user);
      } catch {
        // ignore
      }
    })();
  }, []);

  function routeForRole(role: string): string {
    if (role === "citizen") return "/report";
    if (role === "field_crew") return "/crew";
    return "/";
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const isRegister = selectedPortal === "citizen" && citizenMode === "register";
      const user = isRegister
        ? await registerCitizen({
            full_name: fullName.trim(),
            contact_id: contactId.trim(),
            password,
            ward_code: wardCode.trim(),
          })
        : await loginUser(contactId.trim(), password);

      if (user.role !== selectedPortal && !isRegister) {
        // Still allow valid credential login, just route accurately to their actual role portal
        setCurrentUser(user);
        window.dispatchEvent(new Event("smartroad-auth-changed"));
        router.push(routeForRole(user.role));
        return;
      }

      setCurrentUser(user);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
      router.push(routeForRole(user.role));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickPortalLogin(portal: RolePortalMeta) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const user = await loginUser(portal.demoContact, portal.demoPass);
      setCurrentUser(user);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
      router.push(portal.dest);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Portal sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    setErrorMsg(null);
    try {
      await logoutUser();
      setCurrentUser(null);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
    } finally {
      setBusy(false);
    }
  }

  const ActiveIcon = activeMeta.icon;

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-2">
      <RoadCorridorHero variant="gateway" />

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            Sign In to Your Portal
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Select your account type to report road damage, coordinate municipal repairs, or upload completed fieldwork.
          </p>
        </div>
      </div>

      {currentUser && (
        <Card className="border-[#10b981]/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-[#34d399]" aria-hidden="true" />
              <span className="text-[var(--text-primary)]">
                Signed in as <strong>{currentUser.full_name}</strong> ({currentUser.contact_id})
              </span>
              <Badge variant="info">{formatRoleLabel(currentUser.role)}</Badge>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => router.push(routeForRole(currentUser.role))}
              >
                Open My Portal
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => void handleLogout()}
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign Out
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2 p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      {/* Step 1: Role Portal Selector */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PORTALS.map((portal, idx) => {
          const Icon = portal.icon;
          const isSelected = portal.role === selectedPortal;
          return (
            <motion.button
              key={portal.role}
              type="button"
              initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: 0.28, delay: idx * 0.08, ease: [0.2, 0, 0, 1] }}
              whileTap={{ scale: 0.985 }}
              onClick={() => {
                setSelectedPortal(portal.role);
                setErrorMsg(null);
                setCitizenMode("login");
              }}
              className={`relative rounded-xl border p-4 text-left transition-colors ${
                isSelected
                  ? "border-[#f59e0b] bg-[var(--bg-elevated)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              {isSelected && (
                <motion.span
                  layoutId="login-portal-ring"
                  transition={{ type: "spring", duration: 0.38, bounce: 0 }}
                  className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-[#f59e0b]"
                />
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent-text)]">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <Badge variant={isSelected ? "info" : "neutral"}>
                  {isSelected ? "Selected Portal" : formatRoleLabel(portal.role)}
                </Badge>
              </div>
              <div className="mt-3 text-sm font-semibold text-[var(--text-primary)]">{portal.title}</div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{portal.subtitle}</p>
            </motion.button>
          );
        })}
      </div>

      {/* Step 2: Role-Specific Login / Signup Form + Scope Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <ActiveIcon className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                {selectedPortal === "citizen" && citizenMode === "register"
                  ? "Create Citizen Account"
                  : `Sign In — ${activeMeta.title}`}
              </CardTitle>

              {selectedPortal === "citizen" && (
                <div className="flex gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setCitizenMode("login")}
                    className={`rounded-md px-3 py-1 font-medium ${
                      citizenMode === "login"
                        ? "bg-[#f59e0b] text-[#0c0d0f]"
                        : "border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setCitizenMode("register")}
                    className={`rounded-md px-3 py-1 font-medium ${
                      citizenMode === "register"
                        ? "bg-[#f59e0b] text-[#0c0d0f]"
                        : "border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    New Citizen
                  </button>
                </div>
              )}
            </div>
            <CardDescription>{activeMeta.subtitle}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <form onSubmit={handleFormSubmit} className="space-y-4">
              {selectedPortal === "citizen" && citizenMode === "register" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="auth-full-name" className="mb-1 block text-xs text-[var(--text-primary)]">
                      Full Name *
                    </label>
                    <input
                      id="auth-full-name"
                      type="text"
                      required
                      minLength={2}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Priya Sharma"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-ward" className="mb-1 block text-xs text-[var(--text-primary)]">
                      Ward / Locality (optional)
                    </label>
                    <input
                      id="auth-ward"
                      type="text"
                      value={wardCode}
                      onChange={(e) => setWardCode(e.target.value)}
                      placeholder="e.g., WARD-07"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-contact" className="mb-1 block text-xs text-[var(--text-primary)]">
                  {selectedPortal === "citizen"
                    ? "Email or Phone ID *"
                    : selectedPortal === "municipal_officer"
                    ? "Municipal Officer Email *"
                    : "Field Crew ID / Email *"}
                </label>
                <input
                  id="auth-contact"
                  type="text"
                  required
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  placeholder={activeMeta.demoContact}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1 block text-xs text-[var(--text-primary)]">
                  Password *
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button type="submit" disabled={busy}>
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                  {busy
                    ? "Signing in..."
                    : selectedPortal === "citizen" && citizenMode === "register"
                    ? "Register & Open Citizen Portal"
                    : `Sign In to ${activeMeta.title.split(" ")[0]} Portal`}
                </Button>

                {SHOW_DEMO_LOGIN && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleQuickPortalLogin(activeMeta)}
                  >
                    Quick Demo Login ({activeMeta.demoName})
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
              What You Will See in This Role
            </CardTitle>
            <CardDescription>
              Strict workspace separation — unrelated controls and records stay hidden.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <ul className="space-y-2 text-[var(--text-primary)]">
              {activeMeta.features.map((feat) => (
                <li
                  key={feat}
                  className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5"
                >
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-[#34d399]" aria-hidden="true" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
            {SHOW_DEMO_LOGIN && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-[11px] text-[var(--text-secondary)]">
                Demo account for <strong className="text-[var(--text-primary)]">{activeMeta.demoName}</strong>:{" "}
                <code className="text-[var(--accent-text)]">{activeMeta.demoContact}</code>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
