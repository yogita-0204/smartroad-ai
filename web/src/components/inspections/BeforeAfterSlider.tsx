"use client";

import { useState } from "react";

interface BeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  beforeLabel = "Before Repair",
  afterLabel = "After Repair",
}: BeforeAfterSliderProps) {
  const [splitPct, setSplitPct] = useState(50);

  return (
    <div className="space-y-2.5">
      <div className="relative overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        {/* Base layer: After image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={afterUrl}
          alt={afterLabel}
          className="block max-h-80 w-full object-contain"
        />

        {/* Overlay layer: Before image clipped at splitPct */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={beforeUrl}
            alt={beforeLabel}
            className="block h-full max-h-80 w-full object-contain"
          />
        </div>

        {/* Vertical divider line */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#f59e0b]"
          style={{ left: `${splitPct}%` }}
        />

        <span className="pointer-events-none absolute top-2 left-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
          {beforeLabel}
        </span>
        <span className="pointer-events-none absolute top-2 right-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-[#34d399]">
          {afterLabel}
        </span>
      </div>

      <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
        <label htmlFor="before-after-split" className="shrink-0 font-medium text-[var(--text-primary)]">
          Compare Before / After
        </label>
        <input
          id="before-after-split"
          type="range"
          min={5}
          max={95}
          value={splitPct}
          onChange={(e) => setSplitPct(Number(e.target.value))}
          className="w-full accent-[#fbbf24]"
        />
        <span className="w-10 shrink-0 text-right font-mono tabular-nums text-[var(--text-primary)]">
          {splitPct}%
        </span>
      </div>
    </div>
  );
}
