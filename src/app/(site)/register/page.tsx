import { AuthForms } from "@/components/site-client";
export const metadata = { title: "Create your account" };
export default function P() { return <div className="container-x py-12"><div className="card mx-auto max-w-md"><h1 className="mb-4 text-2xl font-bold">Create your account</h1><AuthForms mode="register" /></div></div>; }
