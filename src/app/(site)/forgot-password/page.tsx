import { AuthForms } from "@/components/site-client";
export const metadata = { title: "Reset your password" };
export default function P() { return <div className="container-x py-12"><div className="card mx-auto max-w-md"><h1 className="mb-4 text-2xl font-bold">Reset your password</h1><AuthForms mode="forgot" /></div></div>; }
