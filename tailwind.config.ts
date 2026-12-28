import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: { extend: { colors: { navy: "rgb(var(--navy) / <alpha-value>)", aqua: "rgb(var(--aqua) / <alpha-value>)", ok: "rgb(var(--ok) / <alpha-value>)" }, fontFamily: { sans: ["ui-sans-serif", "system-ui", "sans-serif"] } } },
} satisfies Config;
