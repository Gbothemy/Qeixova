import PublicBusinessCreatorProfile from "@/components/PublicBusinessCreatorProfile";

export default async function PublicBusinessCreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PublicBusinessCreatorProfile id={id} />;
}
