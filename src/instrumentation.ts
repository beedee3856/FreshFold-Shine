export async function register() {
  if (process.env.NEXT_RUNTIME === "edge" || process.env.DISABLE_JOBS === "true") return;
  const { registerJobs } = require("./instrumentation-node") as typeof import("./instrumentation-node");
  registerJobs();
}
