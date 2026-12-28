import { catalog as getCatalog } from "@/server/services/catalog";
import { approvedReviews, Hero, Section, ServiceCard } from "@/components/site";
export const metadata = { title: "Laundry" };
export default async function Page() {
  const [catalog, reviews] = await Promise.all([getCatalog(), approvedReviews()]);
  return (
    <>
      <Hero title="Laundry and dry cleaning" sub="Washing, pressing, dry cleaning and home textiles with pickup and delivery." />
      {catalog.categories.filter((c) => c.kind === "LAUNDRY").map((c) => {
        const list = catalog.services.filter((s) => s.categoryId === c.id && s.active);
        return list.length ? <Section key={c.id} title={c.name}><div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{list.map((s) => <ServiceCard key={s.id} s={s} catalog={catalog} reviews={reviews} />)}</div></Section> : null;
      })}
    </>
  );
}
