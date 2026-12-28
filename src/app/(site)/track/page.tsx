import { Hero } from "@/components/site";
import { Tracker } from "@/components/site-client";
export const metadata = { title: "Track order" };
export default function Track() { return <><Hero title="Track my order" /><div className="container-x py-10"><Tracker /></div></>; }
