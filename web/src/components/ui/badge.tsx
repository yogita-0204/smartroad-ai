import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        neutral: "border-[#22324a] bg-[#172334] text-[#94a3b8]",
        info: "border-[#38bdf8]/30 bg-[#38bdf8]/10 text-[#38bdf8]",
        success: "border-[#10b981]/30 bg-[#10b981]/10 text-[#34d399]",
        warning: "border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[#fbbf24]",
        danger: "border-[#ef4444]/30 bg-[#ef4444]/10 text-[#f87171]",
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
