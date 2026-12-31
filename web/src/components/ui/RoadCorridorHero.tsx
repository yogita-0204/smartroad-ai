"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { BookOpenCheck, Camera, CheckCircle2, HardHat, MapPin, ShieldCheck } from "lucide-react";

interface RoadCorridorHeroProps {
  variant?: "gateway" | "compact";
  badgeText?: string;
  headline?: string;
  subline?: string;
}

type WorkflowStageKey = "report" | "inspect" | "repair" | "verified";

const WORKFLOW_STAGES: Array<{
  key: WorkflowStageKey;
  label: string;
  location: string;
  status: string;
  detail: string;
  metricLabel: string;
  metricValue: string;
  markerFill: string;
}> = [
  {
    key: "report",
    label: "1. Citizen Photo",
    location: "MG Road · Ward 7",
    status: "Complaint Logged",
    detail: "Resident submits street pothole photo with GPS location & privacy blur.",
    metricLabel: "Intake Check",
    metricValue: "Upper frame blurred",
    markerFill: "#f59e0b",
  },
  {
    key: "inspect",
    label: "2. Engineer Review",
    location: "MG Road · Ward 7",
    status: "Verified Hazard",
    detail: "Municipal officer reviews bounding boxes, confirms D40 pothole, and dispatches crew.",
    metricLabel: "Inspection",
    metricValue: "Crew Assigned",
    markerFill: "#fb923c",
  },
  {
    key: "repair",
    label: "3. Crew Resurfacing",
    location: "MG Road · Ward 7",
    status: "Patchwork Active",
    detail: "Field crew clears debris, primes cut edges, compacts hot-mix asphalt, and logs proof.",
    metricLabel: "Manual Standard",
    metricValue: "Tack & Compaction",
    markerFill: "#38bdf8",
  },
  {
    key: "verified",
    label: "4. Verified Fixed",
    location: "MG Road · Ward 7",
    status: "Before / After Closed",
    detail: "Scene-match audit confirms the same street location is clean before ticket closure.",
    metricLabel: "Audit Status",
    metricValue: "Ticket Closed",
    markerFill: "#10b981",
  },
];

export function RoadCorridorHero({
  variant = "gateway",
  badgeText = "City Road Care & Maintenance Platform",
  headline = "Report Road Damage. Coordinate Crews. Verify Every Fix.",
  subline = "Submit pothole photos in seconds. Municipal engineers inspect surface damage, dispatch repair teams, and confirm completed work with before-and-after proof.",
}: RoadCorridorHeroProps) {
  const isCompact = variant === "compact";
  const reduceMotion = useReducedMotion();
  const [stageIndex, setStageIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || reduceMotion) return;
    const timer = window.setInterval(() => {
      setStageIndex((prev) => (prev + 1) % WORKFLOW_STAGES.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [paused, reduceMotion]);

  const activeStage = WORKFLOW_STAGES[stageIndex];
  const progressPct = ((stageIndex + 1) / WORKFLOW_STAGES.length) * 100;

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.2, 0, 0, 1] }}
      aria-label="Road repair workflow overview"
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
        <div className={isCompact ? "space-y-3 lg:col-span-5" : "space-y-4 lg:col-span-5"}>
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

          {!isCompact && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <Camera className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                Photo Hazard Detection
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <BookOpenCheck className="h-3.5 w-3.5 text-[#f97316]" aria-hidden="true" />
                Highway Repair Manuals
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                Before &amp; After Verification
              </span>
            </div>
          )}
        </div>

        {/* Restrained Live Pavement Workflow Monitor (Framer Motion spring state transitions, no toy 3D) */}
        <div
          className="lg:col-span-7"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                <span>{activeStage.location}</span>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--accent-text)]">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: activeStage.markerFill }}
                  aria-hidden="true"
                />
                {activeStage.status}
              </span>
            </div>

            {/* Clean Architectural Road Cross-Section Track */}
            <div className="relative overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[#191d24] p-4 text-white">
              <div className="relative flex h-24 items-center justify-between overflow-hidden rounded-md border border-white/10 bg-[#222731] px-5">
                {/* Road surface lane markings */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-dashed border-amber-400/55"
                />

                {/* Subtle horizontal inspection sweep line */}
                {!reduceMotion && (
                  <motion.div
                    aria-hidden="true"
                    key={activeStage.key}
                    initial={{ x: "-10%", opacity: 0 }}
                    animate={{ x: "110%", opacity: [0, 0.85, 0] }}
                    transition={{ duration: 1.5, ease: "easeOut" }}
                    className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-transparent via-amber-400/20 to-transparent"
                  />
                )}

                {WORKFLOW_STAGES.map((st, idx) => {
                  const doneOrCurrent = idx <= stageIndex;
                  const isCurrent = idx === stageIndex;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => {
                        setStageIndex(idx);
                        setPaused(true);
                      }}
                      className="relative z-10 flex flex-col items-center gap-1.5 text-center focus-visible:outline-none"
                    >
                      <motion.span
                        animate={{
                          scale: isCurrent ? 1.15 : 1,
                          borderColor: isCurrent
                            ? st.markerFill
                            : doneOrCurrent
                              ? "rgba(255,255,255,0.45)"
                              : "rgba(255,255,255,0.18)",
                          backgroundColor: doneOrCurrent ? "#11151b" : "#1a1f28",
                        }}
                        transition={{ type: "spring", duration: 0.35, bounce: 0 }}
                        className="flex h-8 w-8 items-center justify-center rounded-full border-2 shadow-sm"
                      >
                        {idx === 0 ? (
                          <Camera className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        ) : idx === 1 ? (
                          <ShieldCheck className="h-3.5 w-3.5 text-orange-400" aria-hidden="true" />
                        ) : idx === 2 ? (
                          <HardHat className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        )}
                      </motion.span>
                      <span
                        className={`hidden text-[10px] font-medium sm:inline ${
                          isCurrent ? "text-white" : "text-slate-300/75"
                        }`}
                      >
                        {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Progress strip */}
              <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/10">
                <motion.div
                  className="h-full rounded-full"
                  style={{ backgroundColor: activeStage.markerFill }}
                  animate={{ width: `${progressPct}%` }}
                  transition={{ type: "spring", duration: 0.4, bounce: 0 }}
                />
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeStage.key}
                  initial={reduceMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="text-slate-200">{activeStage.detail}</span>
                  <span className="shrink-0 rounded border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                    {activeStage.metricLabel}: {activeStage.metricValue}
                  </span>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
