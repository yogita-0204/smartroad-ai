"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { motion } from "framer-motion";
import { BookOpenCheck, Camera, CheckCircle2, Eye, Wrench } from "lucide-react";
import type { RoadHeroMode } from "./RoadScene3D";

const RoadScene3D = dynamic(
  () => import("./RoadScene3D").then((m) => m.RoadScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-60 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] sm:h-72">
        Loading road view...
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
  badgeText = "City Road Care & Maintenance Platform",
  headline = "Report Road Damage. Coordinate Crews. Verify Every Fix.",
  subline = "Submit pothole photos in seconds. City engineers inspect road conditions, dispatch repair teams, and confirm finished repairs with before-and-after proof.",
}: RoadCorridorHeroProps) {
  const isCompact = variant === "compact";
  const [heroMode, setHeroMode] = useState<RoadHeroMode>("patrol");

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0, 0, 1] }}
      aria-label="Road repair overview"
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

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <div
              role="tablist"
              aria-label="Road view mode"
              className="relative inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1"
            >
              {(
                [
                  { id: "patrol", label: "Road Damage View", icon: Eye },
                  { id: "repair", label: "Repair Crew View", icon: Wrench },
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
                <Camera className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                Photo Hazard Detection
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <BookOpenCheck className="h-3.5 w-3.5 text-[#f97316]" aria-hidden="true" />
                Official Repair Guides
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                Before &amp; After Verification
              </span>
            </div>
          )}
        </div>

        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                Street Corridor Preview
              </span>
              <span className="shrink-0 font-medium text-[var(--accent-text)]">
                {heroMode === "repair" ? "Crew Resurfacing Active" : "Hazard Detection Active"}
              </span>
            </div>

            <RoadScene3D mode={heroMode} compact={isCompact} />

            <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-secondary)]">
              <span className="truncate">
                {isCompact
                  ? "Inspect · Assign Crew · Verify Repair"
                  : "Citizen Report · Engineer Review · Crew Dispatch · Verified Completion"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
