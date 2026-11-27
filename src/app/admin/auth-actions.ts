"use server";
import { redirect } from "next/navigation";
import { prisma } from "@/server/db";
import { createSession, destroySession, getCurrentStaff } from "@/server/auth/session";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/server/auth/password";
import { rateLimit } from "@/server/rate-limit";
import { currentClientHash } from "@/server/request";
import { audit } from "@/server/audit";
import { fail, type ActionState } from "@/server/admin/action-state";

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const LOGIN_FAILED_MESSAGE = `Неверный e-mail или пароль. После ${MAX_FAILS} неудачных попыток вход блокируется на ${LOCK_MINUTES} минут.`;
export async function loginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(fd.get("password") ?? "").slice(0, 200);
  if (!email || !password) return fail("Введите e-mail и пароль");
  const client = await currentClientHash();
  if (!(await rateLimit(`login:${client}`, 20, 900))) return fail("Слишком много попыток входа. Подождите 15 минут.");

  const user = await prisma.adminUser.findUnique({ where: { email } });
  // One message for an unknown e-mail, a wrong password and a locked account: a different answer for a locked
  // account would tell a stranger that the e-mail belongs to a staff member.
  const generic = fail(LOGIN_FAILED_MESSAGE);
  if (!user || !user.isActive || (user.lockedUntil && user.lockedUntil > new Date())) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH); // equalise timing
    return generic;
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const fails = user.failedLoginCount + 1;
    await prisma.adminUser.update({
      where: { id: user.id },
      data: { failedLoginCount: fails >= MAX_FAILS ? 0 : fails, lockedUntil: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
    });
    if (fails >= MAX_FAILS) await audit(user.id, "auth.locked", "AdminUser", user.id, "Блокировка после неудачных попыток входа");
    return generic;
  }
  await prisma.adminUser.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await createSession(user.id);
  await audit(user.id, "auth.login", "AdminUser", user.id, "Вход в админ-панель");
  redirect("/admin");
}

export async function logoutAction(): Promise<void> {
  const user = await getCurrentStaff();
  await destroySession();
  if (user) await audit(user.id, "auth.logout", "AdminUser", user.id, "Выход");
  redirect("/admin/login");
}
