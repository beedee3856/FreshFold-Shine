import { catalog } from "@/server/services/catalog";
import { Hero, Offers, Section } from "@/components/site";
export const metadata = { title: "Promotions" };
export default async function P() { return <><Hero title="Offers and rewards" sub="Earn loyalty points on every paid order and share your referral code." /><Section title="Current offers"><Offers catalog={await catalog()} /></Section></>; }
