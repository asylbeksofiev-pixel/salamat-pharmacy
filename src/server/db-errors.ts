import "server-only";
import { Prisma } from "@prisma/client";

/** Prisma error codes that mean "the database cannot be reached or is overloaded right now", not "bad request". */
const UNAVAILABLE_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034"]);

/** True for errors worth "try again in a minute": connection, pool timeout, write conflict. */
export function isDatabaseUnavailable(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientInitializationError || e instanceof Prisma.PrismaClientRustPanicError) return true;
  if (e instanceof Prisma.PrismaClientKnownRequestError) return UNAVAILABLE_CODES.has(e.code);
  return false;
}
