"use client";

import { AlertTriangle, CheckCircle2, HardHat, ScanLine } from "lucide-react";

interface RoadCorridorHeroProps {
  variant?: "gateway" | "compact";
  badgeText?: string;
  headline?: string;
  subline?: string;
}

export function RoadCorridorHero({
  variant = "gateway",
  badgeText = "Highway & Municipal Pavement Intelligence",
  headline = "Detect Potholes. Dispatch Repair Crews. Verify Every Lane.",
  subline = "Automated YOLO11n asphalt distress detection, citizen complaint clustering, FHWA repair playbooks, and anti-fraud Before/After road verification.",
}: RoadCorridorHeroProps) {
  const isCompact = variant === "compact";

  return (
    <section
      aria-label="Road damage scanning corridor"
      className="road-enter relative overflow-hidden rounded-2xl border border-[#282c34] bg-[#141619]"
    >
      {/* Top Highway Shoulder Stripe */}
      <div className="h-1 w-full road-stripe-trim opacity-80" aria-hidden="true" />

      <div className={isCompact ? "grid gap-5 p-5 lg:grid-cols-12 lg:items-center" : "grid gap-6 p-6 sm:p-7 lg:grid-cols-12 lg:items-center"}>
        <div className="space-y-3 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#f59e0b]/35 bg-[#f59e0b]/10 px-3 py-1 text-[11px] font-medium text-[#fbbf24]">
            <span className="h-2 w-2 rounded-full bg-[#f59e0b] road-beacon" aria-hidden="true" />
            <span>{badgeText}</span>
          </div>

          <h1
            className={
              isCompact
                ? "font-display text-xl font-bold tracking-tight text-[#f4f4f5] sm:text-2xl"
                : "font-display text-2xl font-bold tracking-tight text-[#f4f4f5] sm:text-3xl"
            }
          >
            {headline}
          </h1>

          <p className="max-w-xl text-xs leading-relaxed text-[#a1a1aa] sm:text-sm">
            {subline}
          </p>

          {!isCompact && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-[#d4d4d8]">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#282c34] bg-[#0c0d0f] px-2.5 py-1">
                <ScanLine className="h-3.5 w-3.5 text-[#f59e0b]" aria-hidden="true" />
                ONNX Pothole &amp; Crack AI
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#282c34] bg-[#0c0d0f] px-2.5 py-1">
                <HardHat className="h-3.5 w-3.5 text-[#f97316]" aria-hidden="true" />
                SoR Budget &amp; Crew Dispatch
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#282c34] bg-[#0c0d0f] px-2.5 py-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" aria-hidden="true" />
                Scene-Matched Proof Audit
              </span>
            </div>
          )}
        </div>

        {/* Live Animated Asphalt Corridor Visualizer */}
        <div className="lg:col-span-6">
          <div className="relative overflow-hidden rounded-xl border border-[#282c34] bg-[#0c0d0f] p-3">
            {/* Telemetry Strip */}
            <div className="mb-2.5 flex items-center justify-between text-[10px] font-mono text-[#a1a1aa]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" aria-hidden="true" />
                CORRIDOR CAM · LANE 01-02
              </span>
              <span className="text-[#fbbf24]">CH 14+200 · ACTIVE SCAN</span>
            </div>

            {/* Road Surface Canvas */}
            <div className="relative h-36 overflow-hidden rounded-lg border border-[#282c34] bg-[#16181c] sm:h-40">
              {/* Asphalt Curb Top & Bottom */}
              <div className="absolute inset-x-0 top-0 h-2 bg-[#23262d]" aria-hidden="true" />
              <div className="absolute inset-x-0 bottom-0 h-2 bg-[#23262d]" aria-hidden="true" />

              {/* Amber Double Center Line */}
              <div
                className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 space-y-1 opacity-75"
                aria-hidden="true"
              >
                <div className="h-[2px] w-full bg-[#f59e0b]/60" />
                <div className="h-[2px] w-full bg-[#f59e0b]/60" />
              </div>

              {/* Streaming Dashed Lane Markings */}
              <div
                className="road-dash-flow pointer-events-none absolute top-[26%] -left-16 flex w-[calc(100%+128px)] gap-8 opacity-45"
                aria-hidden="true"
              >
                {Array.from({ length: 14 }).map((_, idx) => (
                  <span key={`top-${idx}`} className="h-[2px] w-8 shrink-0 rounded bg-[#f4f4f5]" />
                ))}
              </div>
              <div
                className="road-dash-flow pointer-events-none absolute bottom-[26%] -left-16 flex w-[calc(100%+128px)] gap-8 opacity-45"
                aria-hidden="true"
              >
                {Array.from({ length: 14 }).map((_, idx) => (
                  <span key={`bot-${idx}`} className="h-[2px] w-8 shrink-0 rounded bg-[#f4f4f5]" />
                ))}
              </div>

              {/* Stylized Road Distresses with Detection Reticles */}
              {/* D40 Pothole */}
              <div className="absolute top-[18%] left-[15%] flex items-center gap-1.5">
                <div className="relative flex h-11 w-14 items-center justify-center rounded border-2 border-[#f97316] bg-[#f97316]/10">
                  <span className="h-5 w-7 rounded-full border border-[#f97316]/70 bg-[#090a0c]" />
                  <span className="absolute -top-4 left-0 whitespace-nowrap rounded bg-[#f97316] px-1 py-0.5 font-mono text-[9px] font-semibold text-[#0c0d0f]">
                    D40 Pothole
                  </span>
                </div>
              </div>

              {/* D20 Alligator Web */}
              <div className="hidden sm:flex absolute bottom-[14%] left-[44%] items-center">
                <div className="relative flex h-10 w-16 items-center justify-center rounded border-2 border-[#f59e0b] bg-[#f59e0b]/10">
                  <AlertTriangle className="h-4 w-4 text-[#fbbf24]" aria-hidden="true" />
                  <span className="absolute -top-4 left-0 whitespace-nowrap rounded bg-[#f59e0b] px-1 py-0.5 font-mono text-[9px] font-semibold text-[#0c0d0f]">
                    D20 Alligator
                  </span>
                </div>
              </div>

              {/* Repaired Clean Zone on Right */}
              <div className="absolute top-[20%] right-[8%] flex items-center">
                <div className="relative flex h-12 w-20 items-center justify-center rounded border border-dashed border-[#10b981]/80 bg-[#10b981]/10">
                  <span className="inline-flex items-center gap-1 font-mono text-[9px] font-semibold text-[#34d399]">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Patched
                  </span>
                </div>
              </div>

              {/* Animated Vertical Laser Scanner Sweep */}
              <div
                aria-hidden="true"
                className="road-scanner-sweep pointer-events-none absolute inset-y-0 left-0 w-14 bg-gradient-to-r from-transparent via-[#f59e0b]/30 to-[#f59e0b]/80 border-r-2 border-[#fbbf24]"
              />
            </div>

            {/* Footer Pipeline Strip */}
            <div className="mt-2.5 flex items-center justify-between gap-2 text-[10px] text-[#a1a1aa]">
              <span className="truncate">
                {isCompact
                  ? "Photo -> AI Scan -> Crew -> Audit"
                  : "1. Citizen Photo · 2. AI Box Scan · 3. Crew Dispatch · 4. Anti-Fraud Audit"}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[#10b981]">
                CPU ONNX Ready
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
