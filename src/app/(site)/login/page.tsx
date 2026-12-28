import { AuthForms } from "@/components/site-client";
export const metadata = { title: "Welcome back" };
export default function P() { return <div className="container-x py-12"><div className="card mx-auto max-w-md"><h1 className="mb-4 text-2xl font-bold">Welcome back</h1><AuthForms mode="login" /></div></div>; }
