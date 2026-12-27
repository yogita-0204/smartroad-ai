import { InspectionDetailClient } from "@/components/inspections/InspectionDetailClient";

export default async function InspectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <InspectionDetailClient inspectionId={Number(id)} />;
}
