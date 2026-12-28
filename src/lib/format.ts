export const money = (cents: number | null | undefined, currency = "KES") =>
  `${currency} ${((cents ?? 0) / 100).toLocaleString("en-KE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const dateTime = (d: string | Date | null | undefined, timeZone = "Africa/Nairobi") =>
  d ? new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(d)) : "—";
export const dateOnly = (d: string | Date | null | undefined, timeZone = "Africa/Nairobi") =>
  d ? new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(d)) : "—";

/** Offset (ms) of a time zone at a given instant. */
function offset(at: Date, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}
/** "2026-12-24" + "14:30" in the business time zone -> UTC Date. */
export function zoned(date: string, time: string, timeZone = "Africa/Nairobi") {
  const guess = new Date(`${date}T${time}:00Z`);
  return new Date(guess.getTime() - offset(guess, timeZone));
}
export const localDate = (at = new Date(), timeZone = "Africa/Nairobi") => new Date(at.getTime() + offset(at, timeZone)).toISOString().slice(0, 10);
export const localTime = (at: Date, timeZone = "Africa/Nairobi") => new Date(at.getTime() + offset(at, timeZone)).toISOString().slice(11, 16);
export const toCents = (v: unknown) => Math.round(Number(v || 0) * 100);
