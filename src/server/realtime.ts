import { Client } from "pg";
import { db } from "./db";

/** Events only say "something changed"; clients re-fetch through permission-checked APIs. */
export type Event = { topic: string; id?: string; users?: (string | null | undefined)[]; perms?: string[] };
type Sub = (e: Event) => void;
const g = globalThis as unknown as { rt?: { subs: Set<Sub>; client?: Client; connecting?: boolean } };
const state = (g.rt ??= { subs: new Set<Sub>() });

export async function publish(e: Event) {
  await db.$executeRaw`SELECT pg_notify('app_events', ${JSON.stringify(e)})`;
}
async function listen() {
  if (state.client || state.connecting) return;
  state.connecting = true;
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const retry = () => { state.client = undefined; if (state.subs.size) setTimeout(() => listen().catch(() => {}), 2000); };
  try {
    await client.connect();
    client.on("notification", (n) => { const e = JSON.parse(n.payload!) as Event; state.subs.forEach((s) => s(e)); });
    client.on("error", retry);
    client.on("end", retry);
    await client.query("LISTEN app_events");
    state.client = client;
  } catch { retry(); } finally { state.connecting = false; }
}
export async function subscribe(fn: Sub) {
  state.subs.add(fn);
  await listen();
  return () => { state.subs.delete(fn); };
}
