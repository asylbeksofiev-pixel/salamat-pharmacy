// Applies the personal-data retention policy (Settings → retention; docs/privacy/retention.md). Same code as the daily cron.
import { prisma } from "../src/server/db";
import { runRetention } from "../src/server/retention";

runRetention()
  .then((r) =>
    console.log(
      `Обезличено завершённых и отменённых заявок: ${r.anonymized} (срок ${r.days} дн.); незавершённых: ${r.activeExpired} (срок ${r.activeDays ?? "не утверждён"})`,
    ),
  )
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
