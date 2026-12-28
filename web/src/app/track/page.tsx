import { Suspense } from "react";
import { CitizenTrackClient } from "@/components/vision/CitizenTrackClient";

export default function CitizenTrackPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-[var(--text-secondary)]">Loading tracker...</div>}>
      <CitizenTrackClient />
    </Suspense>
  );
}
