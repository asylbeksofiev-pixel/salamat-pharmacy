import { describe, expect, it } from "vitest";
import { buildTracking, CUSTOMER_STAGE_RU, STAGE_BY_STATUS, TRACKING_STAGES } from "@/lib/order-tracking";
import ru from "@/lib/i18n/ru";
import kk from "@/lib/i18n/kk";
import en from "@/lib/i18n/en";
import { can, type StaffIdentity } from "@/server/auth/permissions";

const at = (min: number) => new Date(Date.UTC(2026, 11, 8, 10, min));
const ev = (toStatus: Parameters<typeof buildTracking>[0], min: number) => ({ toStatus, createdAt: at(min) });

describe("order tracking stages", () => {
  it("has the five pickup stages and no delivery stage", () => {
    expect(TRACKING_STAGES).toEqual(["received", "confirming", "assembling", "ready", "issued"]);
    for (const d of [ru, kk, en]) {
      expect(Object.keys(d.tracking.stages)).toEqual([...TRACKING_STAGES]);
      expect(JSON.stringify(d.tracking.stages).toLowerCase()).not.toMatch(/достав|deliver|жеткіз/);
    }
    expect(ru.tracking.stages).toMatchObject({ received: "Заявка получена", confirming: "Аптека подтверждает", assembling: "Заказ собирается", ready: "Готов к получению", issued: "Выдан" });
  });

  it("customer status names match the stages shown to staff", () => {
    for (const [status, stage] of Object.entries(STAGE_BY_STATUS)) {
      expect(CUSTOMER_STAGE_RU[status as keyof typeof CUSTOMER_STAGE_RU]).toBe(ru.tracking.stages[stage]);
      expect(ru.order.statuses[status as keyof typeof ru.order.statuses]).toBe(ru.tracking.stages[stage]);
    }
  });

  it("a new order is at the first stage", () => {
    const t = buildTracking("NEW", at(0), [ev("NEW", 0)]);
    expect(t.steps.map((s) => s.state)).toEqual(["current", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(t.steps[0]!.at).toEqual(at(0));
    expect(t.updatedAt).toEqual(at(0));
    expect(t.cancelled).toBe(false);
  });

  it("marks passed stages with their real time and a skipped stage without one", () => {
    const t = buildTracking("READY", at(0), [ev("NEW", 0), ev("CONFIRMED", 5), ev("READY", 30)]);
    expect(t.steps.map((s) => s.state)).toEqual(["done", "done", "done", "current", "upcoming"]);
    expect(t.steps[1]!.at).toBeNull(); // PROCESSING was skipped: no invented time
    expect(t.steps[2]!.at).toEqual(at(5));
    expect(t.steps[3]!.at).toEqual(at(30));
    expect(t.updatedAt).toEqual(at(30));
  });

  it("a picked-up order has every stage done", () => {
    const t = buildTracking("COMPLETED", at(0), [ev("NEW", 0), ev("PROCESSING", 1), ev("CONFIRMED", 2), ev("READY", 3), ev("COMPLETED", 9)]);
    expect(t.steps.every((s) => s.state === "done")).toBe(true);
    expect(t.steps[4]!.at).toEqual(at(9));
  });

  it("a cancelled order stops at the stage it had reached", () => {
    const t = buildTracking("CANCELLED", at(0), [ev("NEW", 0), ev("PROCESSING", 2), ev("CANCELLED", 4)]);
    expect(t.cancelled).toBe(true);
    expect(t.cancelledAfter).toBe("confirming");
    expect(t.steps.map((s) => s.state)).toEqual(["done", "done", "upcoming", "upcoming", "upcoming"]);
    expect(t.updatedAt).toEqual(at(4));
  });
});

describe("pharmacist questions permission", () => {
  const user = (roles: StaffIdentity["roles"]): StaffIdentity => ({ id: "u", roles, pharmacyIds: [] });
  it("operators and super admins handle questions, others do not", () => {
    expect(can(user(["OPERATOR"]), "questions.manage")).toBe(true);
    expect(can(user(["SUPER_ADMIN"]), "questions.manage")).toBe(true);
    expect(can(user(["CONTENT_MANAGER"]), "questions.manage")).toBe(false);
    expect(can(user(["CASHIER"]), "questions.manage")).toBe(false);
  });
});
