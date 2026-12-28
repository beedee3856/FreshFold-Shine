import { PrismaClient, Prisma } from "@prisma/client";
const g = globalThis as unknown as { prisma?: PrismaClient };
export const db = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prisma = db;
export type Tx = Prisma.TransactionClient;

/** Atomic, gap-tolerant reference numbers such as LD-261224-0007. */
export async function nextNumber(tx: Tx, prefix: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date()).replaceAll("-", "").slice(2);
  const c = await tx.counter.upsert({ where: { key: `${prefix}-${day}` }, update: { value: { increment: 1 } }, create: { key: `${prefix}-${day}`, value: 1 } });
  return `${prefix}-${day}-${String(c.value).padStart(4, "0")}`;
}
