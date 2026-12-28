import { notFound } from "next/navigation";
import { InspectionDetailClient } from "@/components/inspections/InspectionDetailClient";

export default async function InspectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = Number(id);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    notFound();
  }
  return <InspectionDetailClient inspectionId={parsed} />;
}
