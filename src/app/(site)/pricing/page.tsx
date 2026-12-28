import { catalog as getCatalog } from "@/server/services/catalog";
import { Hero, Offers, PriceTables, Section } from "@/components/site";
import { Calculator } from "@/components/site-client";
export const metadata = { title: "Pricing" };
export default async function Pricing() {
  const catalog = await getCatalog();
  return (
    <>
      <Hero title="Clear, published pricing" sub="Estimate your cost, compare packages or request a custom quotation." />
      <Section title="Cost calculator"><Calculator catalog={JSON.parse(JSON.stringify(catalog))} /></Section>
      <Section title="Offers and packages"><Offers catalog={catalog} /></Section>
      <Section title="Laundry prices"><PriceTables catalog={catalog} kind="LAUNDRY" /></Section>
      <Section title="Car wash prices by vehicle"><PriceTables catalog={catalog} kind="CARWASH" /></Section>
    </>
  );
}
