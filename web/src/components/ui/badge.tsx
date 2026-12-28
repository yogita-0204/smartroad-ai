import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        neutral: "border-[#343944] bg-[#1c1f24] text-[#a1a1aa]",
        info: "border-[#f59e0b]/35 bg-[#f59e0b]/12 text-[#fbbf24]",
        success: "border-[#10b981]/35 bg-[#10b981]/12 text-[#34d399]",
        warning: "border-[#f97316]/35 bg-[#f97316]/12 text-[#fb923c]",
        danger: "border-[#ef4444]/35 bg-[#ef4444]/12 text-[#f87171]",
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
