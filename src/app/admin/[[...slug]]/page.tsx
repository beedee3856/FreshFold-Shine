import AdminApp from "@/components/admin";
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const slug = (await params).slug ?? [];
  return <AdminApp key={slug.join("/")} slug={slug} />;
}
