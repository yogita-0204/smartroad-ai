"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  HardHat,
  LogOut,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { getAuthMe, loginUser, logoutUser, registerCitizen } from "@/lib/api";
import type { UserAccount } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const DEMO_ACCOUNTS = [
  {
    label: "Asha Citizen",
    roleLabel: "Citizen",
    contact: "citizen@smartroad.local",
    pass: "citizen123",
    desc: "Report potholes, +1 existing spots, track repairs",
    dest: "/report",
  },
  {
    label: "Meera Officer (PWD)",
    roleLabel: "Municipal Officer",
    contact: "officer@smartroad.local",
    pass: "officer123",
    desc: "Verify AI boxes, assign crew, audit After-Repair photos",
    dest: "/",
  },
  {
    label: "Suresh Gang-B Crew",
    roleLabel: "Field Crew",
    contact: "crew@smartroad.local",
    pass: "crew123",
    desc: "View assigned work orders & submit completion proof",
    dest: "/crew",
  },
];

export function LoginClient() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  const [fullName, setFullName] = useState("");
  const [contactId, setContactId] = useState("");
  const [password, setPassword] = useState("");
  const [wardCode, setWardCode] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const user =
        mode === "login"
          ? await loginUser(contactId.trim(), password)
          : await registerCitizen({
              full_name: fullName.trim(),
              contact_id: contactId.trim(),
              password,
              ward_code: wardCode.trim(),
            });
      setCurrentUser(user);
      setStatusMsg(`Signed in as ${user.full_name} (${user.role}).`);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
      router.push(user.role === "citizen" ? "/report" : user.role === "field_crew" ? "/crew" : "/");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickSignIn(contact: string, pass: string, dest: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const user = await loginUser(contact, pass);
      setCurrentUser(user);
      setStatusMsg(`Switched session to ${user.full_name} (${user.role}).`);
      window.dispatchEvent(new Event("smartroad-auth-changed"));
      router.push(dest);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Quick sign-in failed.");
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
      setStatusMsg("Signed out cleanly.");
      window.dispatchEvent(new Event("smartroad-auth-changed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f8fafc]">
          Role Portal &amp; Account Access
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          PBKDF2-protected local accounts separate Citizen, Municipal Officer, and Field Crew permissions cleanly using signed HttpOnly sessions.
        </p>
      </div>

      {currentUser && (
        <Card className="border-[#10b981]/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-[#34d399]" aria-hidden="true" />
              <span className="text-[#f8fafc]">
                Active session: <strong>{currentUser.full_name}</strong> ({currentUser.contact_id})
              </span>
              <Badge variant="info">{currentUser.role}</Badge>
              {currentUser.ward_code && (
                <Badge variant="neutral">{currentUser.ward_code}</Badge>
              )}
            </div>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </Button>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2 p-4 text-xs text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      {statusMsg && (
        <Card className="border-[#38bdf8]/40">
          <CardContent className="p-4 text-xs text-[#7dd3fc]">{statusMsg}</CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>{mode === "login" ? "Sign In" : "Register Citizen Account"}</CardTitle>
              <div className="flex gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setMode("login")}
                  className={`rounded-md px-3 py-1 font-medium ${
                    mode === "login"
                      ? "bg-[#38bdf8] text-[#080d16]"
                      : "border border-[#1e2d44] text-[#94a3b8] hover:text-[#f8fafc]"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setMode("register")}
                  className={`rounded-md px-3 py-1 font-medium ${
                    mode === "register"
                      ? "bg-[#38bdf8] text-[#080d16]"
                      : "border border-[#1e2d44] text-[#94a3b8] hover:text-[#f8fafc]"
                  }`}
                >
                  New Citizen
                </button>
              </div>
            </div>
            <CardDescription>
              {mode === "login"
                ? "Sign in with your account email or ID."
                : "Public registration creates Citizen accounts with anti-spam rate guards."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "register" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="auth-full-name" className="mb-1 block text-xs text-[#cbd5e1]">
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
                      className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc]"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-ward" className="mb-1 block text-xs text-[#cbd5e1]">
                      Ward / Area (optional)
                    </label>
                    <input
                      id="auth-ward"
                      type="text"
                      value={wardCode}
                      onChange={(e) => setWardCode(e.target.value)}
                      placeholder="e.g., WARD-07"
                      className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-contact" className="mb-1 block text-xs text-[#cbd5e1]">
                  Email or User ID *
                </label>
                <input
                  id="auth-contact"
                  type="text"
                  required
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  placeholder="officer@smartroad.local"
                  className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc]"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1 block text-xs text-[#cbd5e1]">
                  Password *
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 4 characters"
                  className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc]"
                />
              </div>

              <Button type="submit" disabled={busy}>
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                {busy ? "Please wait..." : mode === "login" ? "Sign In" : "Create Citizen Account"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              Local Role Switcher
            </CardTitle>
            <CardDescription>
              Test real role permissions across Citizen, PWD Officer, and Field Crew workflows in one click.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {DEMO_ACCOUNTS.map((acc) => (
              <div
                key={acc.contact}
                className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#f8fafc]">{acc.label}</span>
                  <Badge variant="neutral">{acc.roleLabel}</Badge>
                </div>
                <p className="mt-1 text-[11px] text-[#94a3b8]">{acc.desc}</p>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[#64748b]">{acc.contact}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleQuickSignIn(acc.contact, acc.pass, acc.dest)}
                  >
                    {acc.roleLabel === "Field Crew" ? (
                      <HardHat className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Use Role
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
