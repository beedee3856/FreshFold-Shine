import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { Hero, Section } from "@/components/site";
export const metadata = { title: "About us" };
export default async function About() {
  const [{ business: b }, team] = await Promise.all([getSettings(), db.teamMember.findMany({ orderBy: { sort: "asc" } })]);
  const cards = (list: string[][]) => <div className="grid gap-4 md:grid-cols-3">{list.map(([t, d]) => <div key={t} className="card"><h3 className="font-bold">{t}</h3><p className="mt-1 text-sm text-slate-600">{d}</p></div>)}</div>;
  return (
    <>
      <Hero title={`About ${b.name}`} sub={b.about} />
      <Section title="Mission, vision and values">{cards([["Our mission", b.mission], ["Our vision", b.vision], ["Our values", b.values]])}</Section>
      <Section title="Service standards, hygiene and quality">{cards([["Every item accounted for", "Orders carry a barcode that staff scan as your laundry moves between stages."], ["Clean processes", "Loads are kept separate per order, with a quality inspection before packaging."], ["Clear communication", "Price changes are shown to you for approval before work continues."]])}</Section>
      <Section title="Why choose us">{cards([["Convenient", "Online ordering, pickup, delivery and reserved car wash slots."], ["Transparent", "Published prices and a timestamped history of every order."], ["Secure payments", "Orders are marked paid only after the payment is verified."]])}</Section>
      {team.length > 0 && <Section title="Our team"><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{team.map((t) => <div key={t.id} className="card text-center">{t.photoUrl && <img src={t.photoUrl} alt={t.name} className="mx-auto h-24 w-24 rounded-full object-cover" />}<h3 className="mt-2 font-bold">{t.name}</h3><p className="text-sm text-slate-500">{t.title}</p></div>)}</div></Section>}
    </>
  );
}
