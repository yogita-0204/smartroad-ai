import { Suspense } from "react";
import { CitizenTrackClient } from "@/components/vision/CitizenTrackClient";

export default function CitizenTrackPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-[#94a3b8]">Loading tracker...</div>}>
      <CitizenTrackClient />
    </Suspense>
  );
}
