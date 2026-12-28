import DriverApp from "@/components/driver";
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const slug = (await params).slug ?? [];
  return <DriverApp key={slug.join("/")} slug={slug} />;
}
