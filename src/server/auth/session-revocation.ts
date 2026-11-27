import type { Prisma } from "@prisma/client";

/**
 * Which sessions to end after a staff member's roles, status or password change.
 * Another member: all their sessions. Oneself: all other sessions (e.g. a stolen one after a password change),
 * but not the session making the change.
 */
export function sessionRevocationWhere(targetId: string, actorId: string, currentTokenHash: string | null): Prisma.AdminSessionWhereInput {
  if (targetId === actorId && currentTokenHash) return { adminUserId: targetId, NOT: { tokenHash: currentTokenHash } };
  return { adminUserId: targetId };
}
