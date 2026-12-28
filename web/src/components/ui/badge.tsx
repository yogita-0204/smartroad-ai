import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        neutral:
          "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
        info: "border-[#f59e0b]/40 bg-[#f59e0b]/12 text-[var(--accent-text)]",
        success:
          "border-[#10b981]/35 bg-[#10b981]/12 text-emerald-700 dark:text-emerald-400",
        warning:
          "border-[#f97316]/35 bg-[#f97316]/12 text-orange-700 dark:text-orange-400",
        danger:
          "border-[#ef4444]/35 bg-[#ef4444]/12 text-red-700 dark:text-red-400",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
