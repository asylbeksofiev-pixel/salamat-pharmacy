// Production configuration checks shown to the Super Admin on the dashboard. Reports only what is configured, never a
// value: no passwords, keys or full connection strings.
import "server-only";
import { env } from "./env";

export interface DatabaseUrlInfo {
  configured: boolean;
  user?: string;
  host?: string;
  /** The role that owns the database (Neon creates "<db>_owner"): it may change the schema and drop tables. */
  ownerRole?: boolean;
  /** sslmode from the URL, or "not required in URL". */
  tls?: string;
}

export function describeDatabaseUrl(url: string): DatabaseUrlInfo {
  if (!url) return { configured: false };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { configured: false };
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return { configured: false };
  const user = decodeURIComponent(u.username);
  return {
    configured: true,
    user,
    host: u.hostname,
    ownerRole: user === "postgres" || /_owner$/.test(user),
    tls: u.searchParams.get("sslmode") ?? "not required in URL",
  };
}

export interface HealthCheck {
  key: string;
  ok: boolean;
  label: string;
  detail: string;
}

/** The URL the build uses for migrations: the same order as the buildCommand in vercel.json. */
function migrationUrl(): { url: string; source: string } {
  if (process.env.MIGRATION_DATABASE_URL) return { url: process.env.MIGRATION_DATABASE_URL, source: "MIGRATION_DATABASE_URL" };
  if (process.env.DATABASE_URL_UNPOOLED) return { url: process.env.DATABASE_URL_UNPOOLED, source: "DATABASE_URL_UNPOOLED" };
  return { url: process.env.DATABASE_URL ?? "", source: "DATABASE_URL" };
}

/** Checks for the dashboard. "ok: false" means something to fix or to decide, not that the site is down. */
export function productionChecks(): HealthCheck[] {
  const runtime = describeDatabaseUrl(process.env.DATABASE_URL ?? "");
  const m = migrationUrl();
  const migrate = describeDatabaseUrl(m.url);
  const tlsOk = !!runtime.tls && ["require", "verify-ca", "verify-full"].includes(runtime.tls);
  const tlsSet = runtime.tls && runtime.tls !== "not required in URL";
  const separateMigrations = runtime.configured && migrate.configured && migrate.user !== runtime.user;
  return [
    {
      key: "app_secret",
      ok: !!process.env.APP_SECRET && process.env.APP_SECRET.length >= 32,
      label: "APP_SECRET",
      detail: process.env.APP_SECRET ? (process.env.APP_SECRET.length >= 32 ? "задан" : "короче 32 символов") : "не задан: ключ для хешей IP выводится из DATABASE_URL",
    },
    { key: "cron_secret", ok: !!process.env.CRON_SECRET, label: "CRON_SECRET", detail: process.env.CRON_SECRET ? "задан" : "не задан: ежедневное обезличивание заявок и повтор уведомлений не запускаются" },
    {
      key: "db_role",
      ok: runtime.configured && runtime.ownerRole === false,
      label: "Роль базы данных сайта",
      detail: runtime.configured ? `${runtime.user}${runtime.ownerRole ? " — роль владельца базы; нужна ограниченная роль (docs/privacy/database-roles.sql)" : ""}` : "DATABASE_URL не задан",
    },
    {
      key: "db_tls",
      ok: tlsOk,
      label: "TLS к базе",
      detail: !runtime.configured ? "—" : tlsSet ? `sslmode=${runtime.tls}` : "sslmode не указан в DATABASE_URL — добавьте ?sslmode=require",
    },
    {
      key: "db_migrate_role",
      ok: separateMigrations,
      label: "Отдельная роль для миграций",
      detail: !migrate.configured
        ? `${m.source} не задан`
        : separateMigrations
          ? `${migrate.user} (из ${m.source})`
          : `миграции выполняются той же ролью, что и сайт (${migrate.user}, из ${m.source}); задайте MIGRATION_DATABASE_URL`,
    },
    { key: "demo", ok: !env.showDemoData, label: "Демо-данные", detail: env.showDemoData ? "SHOW_DEMO_DATA включён" : "выключены" },
  ];
}
