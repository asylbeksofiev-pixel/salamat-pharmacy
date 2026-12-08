// Customer-facing order stages, mapped onto the statuses staff set in the admin panel (OrderStatus).
// Pickup only: there is no "on the way" or "delivered" stage — delivery is not connected (settings.checkout).
import type { OrderStatusValue } from "./order-status";

export const TRACKING_STAGES = ["received", "confirming", "assembling", "ready", "issued"] as const;
export type TrackingStage = (typeof TRACKING_STAGES)[number];

/** Which status puts the order at which stage. CANCELLED has no stage of its own. */
export const STAGE_BY_STATUS: Record<Exclude<OrderStatusValue, "CANCELLED">, TrackingStage> = {
  NEW: "received",
  PROCESSING: "confirming",
  CONFIRMED: "assembling",
  READY: "ready",
  COMPLETED: "issued",
};

const STATUS_BY_STAGE: Record<TrackingStage, OrderStatusValue> = {
  received: "NEW",
  confirming: "PROCESSING",
  assembling: "CONFIRMED",
  ready: "READY",
  issued: "COMPLETED",
};

/** Admin hint: what the customer sees for each status (shown next to the status selector). */
export const CUSTOMER_STAGE_RU: Record<OrderStatusValue, string> = {
  NEW: "Заявка получена",
  PROCESSING: "Аптека подтверждает",
  CONFIRMED: "Заказ собирается",
  READY: "Готов к получению",
  COMPLETED: "Выдан",
  CANCELLED: "Заказ отменён",
};

export interface TrackingEvent {
  toStatus: OrderStatusValue;
  createdAt: Date;
}

export interface TrackingStep {
  stage: TrackingStage;
  state: "done" | "current" | "upcoming";
  /** When the order reached this stage (last such status change); null when skipped or not reached. */
  at: Date | null;
}

export interface Tracking {
  steps: TrackingStep[];
  cancelled: boolean;
  /** Stage the order was at when it was cancelled (the steps up to it stay "done"). */
  cancelledAfter: TrackingStage | null;
  /** Last status change (or creation). */
  updatedAt: Date;
}

/**
 * Builds the stepper for an order. A stage the operator skipped (NEW → CONFIRMED without PROCESSING) is shown as
 * passed, without a time: nothing is made up.
 */
export function buildTracking(status: OrderStatusValue, createdAt: Date, events: TrackingEvent[]): Tracking {
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const lastAt = (s: OrderStatusValue) => sorted.findLast((e) => e.toStatus === s)?.createdAt ?? null;
  const updatedAt = sorted.length ? sorted[sorted.length - 1]!.createdAt : createdAt;
  const cancelled = status === "CANCELLED";
  let reached: TrackingStage;
  if (cancelled) {
    // The furthest stage reached before the cancellation.
    const before = sorted.filter((e) => e.toStatus !== "CANCELLED").at(-1)?.toStatus;
    reached = before && before !== "CANCELLED" ? STAGE_BY_STATUS[before] : "received";
  } else {
    reached = STAGE_BY_STATUS[status];
  }
  const idx = TRACKING_STAGES.indexOf(reached);
  const steps = TRACKING_STAGES.map((stage, i): TrackingStep => {
    const at = stage === "received" ? (lastAt("NEW") ?? createdAt) : lastAt(STATUS_BY_STAGE[stage]);
    if (i < idx) return { stage, state: "done", at };
    if (i === idx) return { stage, state: cancelled ? "done" : stage === "issued" ? "done" : "current", at };
    return { stage, state: "upcoming", at: null };
  });
  return { steps, cancelled, cancelledAfter: cancelled ? reached : null, updatedAt };
}
