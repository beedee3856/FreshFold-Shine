import { readToken, userFromToken } from "@/server/auth";
import { subscribe, Event } from "@/server/realtime";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Server-Sent Events. Each user only receives events addressed to them or to a permission they hold. */
export async function GET(req: Request) {
  const token = readToken(req.headers.get("cookie"));
  let user = await userFromToken(token);
  if (!user) return new Response("Unauthorized", { status: 401 });
  const enc = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream({
    async start(ctrl) {
      let closed = false;
      const send = (s: string) => { if (!closed) try { ctrl.enqueue(enc.encode(s)); } catch { close(); } };
      const unsubscribe = await subscribe((e: Event) => {
        const allowed = e.users?.includes(user!.id) || (user!.type === "STAFF" && e.perms?.some((p) => user!.perms.includes(p)));
        if (allowed) send(`data: ${JSON.stringify({ topic: e.topic, id: e.id })}\n\n`);
      });
      let beats = 0;
      const ping = setInterval(async () => {
        send(": ping\n\n");
        // Re-check the session so suspended or signed-out users are cut off.
        if (++beats % 3 === 0 && !(user = await userFromToken(token))) close();
      }, 20_000);
      close = () => { if (closed) return; closed = true; clearInterval(ping); unsubscribe(); try { ctrl.close(); } catch {} };
      req.signal.addEventListener("abort", close);
      send("retry: 3000\ndata: {\"topic\":\"connected\"}\n\n");
    },
    cancel() { close(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
