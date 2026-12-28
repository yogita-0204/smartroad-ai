"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { motion } from "framer-motion";
import { HardHat, Radar, ScanLine, ShieldCheck, Wrench } from "lucide-react";
import type { RoadHeroMode } from "./RoadScene3D";

const RoadScene3D = dynamic(
  () => import("./RoadScene3D").then((m) => m.RoadScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-60 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-secondary)] sm:h-72">
        Initializing 3D Road Inspection Engine...
      </div>
    ),
  }
);

interface RoadCorridorHeroProps {
  variant?: "gateway" | "compact";
  badgeText?: string;
  headline?: string;
  subline?: string;
}

export function RoadCorridorHero({
  variant = "gateway",
  badgeText = "Highway & Municipal Pavement Intelligence",
  headline = "Detect Potholes. Dispatch Crews. Verify Every Repaired Lane.",
  subline = "Real-time YOLO11n asphalt inspection, citizen spot clustering, FHWA & India NRRDA repair manuals, and Before/After scene-match proof.",
}: RoadCorridorHeroProps) {
  const isCompact = variant === "compact";
  const [heroMode, setHeroMode] = useState<RoadHeroMode>("patrol");
  const [scanCount, setScanCount] = useState(142);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0, 0, 1] }}
      aria-label="Interactive 3D road inspection corridor"
      className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]"
    >
      <div className="h-[3px] w-full road-stripe-trim opacity-85" aria-hidden="true" />

      <div
        className={
          isCompact
            ? "grid gap-5 p-5 lg:grid-cols-12 lg:items-center"
            : "grid gap-6 p-6 sm:p-7 lg:grid-cols-12 lg:items-center"
        }
      >
        <div className={isCompact ? "space-y-3 lg:col-span-5" : "space-y-3.5 lg:col-span-5"}>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#f59e0b]/40 bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-medium text-[var(--accent-text)]">
            <span className="h-2 w-2 rounded-full bg-[#f59e0b]" aria-hidden="true" />
            <span>{badgeText}</span>
          </div>

          <h1
            className={
              isCompact
                ? "font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl"
                : "font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl"
            }
          >
            {headline}
          </h1>

          <p className="max-w-xl text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
            {subline}
          </p>

          {/* Interactive Framer Motion 3D Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <div
              role="tablist"
              aria-label="3D road animation mode"
              className="relative inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1"
            >
              {(
                [
                  { id: "patrol", label: "Live 3D AI Patrol", icon: Radar },
                  { id: "repair", label: "Crew Repair Dispatch", icon: Wrench },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = heroMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setHeroMode(tab.id)}
                    className={`relative z-10 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "text-[var(--accent-ink)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="hero-mode-pill"
                        transition={{ type: "spring", duration: 0.38, bounce: 0 }}
                        className="absolute inset-0 -z-10 rounded-md bg-[#f59e0b]"
                      />
                    )}
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {!isCompact && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <ScanLine className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                ONNX FP32 Detection
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <HardHat className="h-3.5 w-3.5 text-[#f97316]" aria-hidden="true" />
                FHWA + India NRRDA Manuals
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                Anti-Fraud Scene Audit
              </span>
            </div>
          )}
        </div>

        {/* Real-Time Three.js 3D Asphalt Corridor + Perspective HUD Reticles */}
        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2 px-1 text-[10px] font-mono text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                REAL-TIME 3D CORRIDOR SIMULATOR
              </span>
              <span className="shrink-0 font-semibold text-[var(--accent-text)]">
                SCAN LOCKS: {scanCount}
              </span>
            </div>

            <RoadScene3D
              mode={heroMode}
              compact={isCompact}
              onScanCount={setScanCount}
            />

            <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[10px] text-[var(--text-secondary)]">
              <span className="truncate">
                {isCompact
                  ? "3D Patrol · AI Reticle · Crew Patch"
                  : "1. Citizen Photo · 2. 3D AI Patrol · 3. HMA Crew Patch · 4. Scene Audit"}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono font-medium text-emerald-600 dark:text-emerald-400">
                WebGL 60fps · Dual Theme
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
