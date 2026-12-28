"use client";

import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import { CheckCircle2, HardHat, ScanLine, ShieldCheck, SlidersHorizontal } from "lucide-react";

interface RoadCorridorHeroProps {
  variant?: "gateway" | "compact";
  badgeText?: string;
  headline?: string;
  subline?: string;
}

interface RealDetectionBox {
  id: string;
  label: string;
  conf: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  color: string;
  delay: number;
}

// Measured YOLO11n ONNX detections on real showcase road image (720x720)
const REAL_DETECTIONS: RealDetectionBox[] = [
  {
    id: "d40-left",
    label: "D40 Pothole",
    conf: "57%",
    leftPct: 10.1,
    topPct: 72.4,
    widthPct: 26.9,
    heightPct: 12.8,
    color: "#f97316",
    delay: 0.12,
  },
  {
    id: "d20-center",
    label: "D20 Alligator",
    conf: "82%",
    leftPct: 43.8,
    topPct: 68.2,
    widthPct: 46.0,
    heightPct: 24.5,
    color: "#f59e0b",
    delay: 0.24,
  },
  {
    id: "d40-right",
    label: "D40 Pothole",
    conf: "71%",
    leftPct: 69.5,
    topPct: 75.1,
    widthPct: 11.5,
    heightPct: 8.4,
    color: "#f97316",
    delay: 0.34,
  },
];

export function RoadCorridorHero({
  variant = "gateway",
  badgeText = "Highway & Municipal Pavement Intelligence",
  headline = "Detect Potholes. Dispatch Crews. Verify Every Repaired Lane.",
  subline = "Real-world YOLO11n asphalt inspection, citizen spot clustering, FHWA & India NRRDA repair manuals, and Before/After scene-match proof.",
}: RoadCorridorHeroProps) {
  const isCompact = variant === "compact";
  const reduceMotion = useReducedMotion();
  const [heroMode, setHeroMode] = useState<"scan" | "compare">("scan");
  const [isInteracting, setIsInteracting] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);

  const rawSplit = useMotionValue(12);
  const springSplit = useSpring(rawSplit, { stiffness: 180, damping: 28, mass: 0.6 });
  const clipBefore = useMotionTemplate`inset(0 ${springSplit}% 0 0)`;
  const lineLeft = useMotionTemplate`calc(100% - ${springSplit}%)`;

  // Smooth continuous optical inspection glide when user is not actively hovering/dragging
  useEffect(() => {
    if (reduceMotion || isInteracting) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      const pct =
        heroMode === "compare"
          ? 50 + Math.sin(elapsed * 0.9) * 30
          : 14 + Math.sin(elapsed * 0.7) * 6;
      rawSplit.set(pct);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [heroMode, isInteracting, rawSplit, reduceMotion]);

  function updateFromPointer(clientX: number) {
    if (!frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const xPct = Math.max(8, Math.min(92, ((clientX - rect.left) / rect.width) * 100));
    rawSplit.set(100 - xPct);
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0, 0, 1] }}
      aria-label="Real road surface inspection showcase"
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
        <div className="space-y-3.5 lg:col-span-6">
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

          {/* Interactive Framer Motion Mode Switcher */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div
              role="tablist"
              aria-label="Showcase mode"
              className="relative inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1"
            >
              {(
                [
                  { id: "scan", label: "AI Pothole Scan", icon: ScanLine },
                  { id: "compare", label: "Before / After Lens", icon: SlidersHorizontal },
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
            <div className="flex flex-wrap items-center gap-2.5 pt-1 text-[11px] text-[var(--text-secondary)]">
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

        {/* Real-Photo Interactive Framer Motion Road Scanner & Split Proof */}
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
            <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-mono text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                REAL ASPHALT FEED · MOVE POINTER TO INSPECT
              </span>
              <span className="font-semibold text-[var(--accent-text)]">
                {heroMode === "scan" ? "AI SCANNER ACTIVE" : "REPAIR WIPE LENS"}
              </span>
            </div>

            <div
              ref={frameRef}
              onPointerEnter={() => setIsInteracting(true)}
              onPointerMove={(e) => updateFromPointer(e.clientX)}
              onPointerLeave={() => setIsInteracting(false)}
              className={
                isCompact
                  ? "relative h-48 w-full cursor-ew-resize overflow-hidden rounded-lg border border-black/10 dark:border-white/10 select-none sm:h-52"
                  : "relative h-56 w-full cursor-ew-resize overflow-hidden rounded-lg border border-black/10 dark:border-white/10 select-none sm:h-64"
              }
            >
              {/* Base photo: Repaired clean asphalt road */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/showcase/repaired-road.jpg"
                alt="Verified repaired road surface"
                draggable={false}
                className="absolute inset-0 h-full w-full object-cover object-center"
              />

              {/* Subtle After-Repair badge on right edge */}
              <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-black/75 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 backdrop-blur-xs">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Repaired Road
              </span>

              {/* Overlay photo: Damaged pothole road clipped interactively with spring */}
              <motion.div
                style={{ clipPath: clipBefore }}
                className="pointer-events-none absolute inset-0"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/showcase/damage-road.jpg"
                  alt="Damaged asphalt road with YOLO11n pothole detections"
                  draggable={false}
                  className="h-full w-full object-cover object-center"
                />

                {/* Real YOLO11n Detection Callout Reticles */}
                <AnimatePresence>
                  {heroMode === "scan" &&
                    REAL_DETECTIONS.map((det) => (
                      <motion.div
                        key={det.id}
                        initial={{ opacity: 0, scale: 0.92 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{
                          type: "spring",
                          duration: 0.35,
                          bounce: 0,
                          delay: det.delay,
                        }}
                        style={{
                          left: `${det.leftPct}%`,
                          top: `${det.topPct}%`,
                          width: `${det.widthPct}%`,
                          height: `${det.heightPct}%`,
                          borderColor: det.color,
                        }}
                        className="absolute rounded-sm border-2 bg-black/15 shadow-xs"
                      >
                        <span
                          style={{ backgroundColor: det.color }}
                          className="absolute -top-4 left-0 whitespace-nowrap rounded-xs px-1 py-0.2 font-mono text-[9px] font-bold text-[#0c0d0f]"
                        >
                          {det.label} · {det.conf}
                        </span>
                      </motion.div>
                    ))}
                </AnimatePresence>

                <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/45 bg-black/75 px-2 py-0.5 font-mono text-[10px] font-medium text-[#fbbf24] backdrop-blur-xs">
                  Before Scan (YOLO11n)
                </span>
              </motion.div>

              {/* Spring-Driven Optical Laser Divider Line & Handle */}
              <motion.div
                style={{ left: lineLeft }}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 z-20 w-[2px] -translate-x-1/2 bg-[#fbbf24] shadow-[0_0_16px_rgba(245,158,11,0.85)]"
              >
                <div className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#fbbf24] bg-[#0c0d0f]/90 text-[#fbbf24] shadow-md">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </div>
              </motion.div>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[10px] text-[var(--text-secondary)]">
              <span className="truncate">
                {isCompact
                  ? "Photo · AI Box · Crew · Audit"
                  : "1. Citizen Photo · 2. AI Scan · 3. Crew Dispatch · 4. Proof Audit"}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono font-medium text-emerald-600 dark:text-emerald-400">
                ONNX CPU Ready
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
