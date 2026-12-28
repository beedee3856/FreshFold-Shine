import CustomerApp from "@/components/customer";
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const slug = (await params).slug ?? [];
  return <CustomerApp key={slug.join("/")} slug={slug} />;
}
