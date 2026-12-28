import { runJobs } from "./server/services/jobs";

export function registerJobs() {
  setInterval(() => runJobs().catch((e) => console.error("jobs", e.message)), 5 * 60_000).unref?.();
}
