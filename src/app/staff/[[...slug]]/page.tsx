import StaffApp from "@/components/staff";
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const slug = (await params).slug ?? [];
  return <StaffApp key={slug.join("/")} slug={slug} />;
}
