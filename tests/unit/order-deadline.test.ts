import { describe, expect, it } from "vitest";
import { deadlineLabel, deadlineState, isAwaitingAnswer } from "@/lib/order-deadline";

const t0 = new Date("2026-12-08T10:00:00Z");
describe("answer deadline", () => {
  it("counts from creation and flags overdue requests", () => {
    const ok = deadlineState(t0, 30, new Date(t0.getTime() + 18 * 60_000));
    expect(ok).toMatchObject({ overdue: false, minutesLeft: 12 });
    expect(deadlineLabel(ok)).toBe("осталось 12 мин");
    const late = deadlineState(t0, 30, new Date(t0.getTime() + 95 * 60_000));
    expect(late.overdue).toBe(true);
    expect(deadlineLabel(late)).toBe("просрочено на 1 ч 05 мин");
  });
  it("applies only while the pharmacy has not answered", () => {
    expect(isAwaitingAnswer("NEW") && isAwaitingAnswer("PROCESSING")).toBe(true);
    expect(isAwaitingAnswer("CONFIRMED") || isAwaitingAnswer("CANCELLED")).toBe(false);
  });
});
