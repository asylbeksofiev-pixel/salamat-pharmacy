// Deadline for a pharmacy to answer a new request (confirm availability and price by phone).
// Counted from the moment the request was created; applies while the request is NEW or PROCESSING.
export const ANSWER_STATUSES = ["NEW", "PROCESSING"] as const;

export interface DeadlineState {
  deadline: Date;
  overdue: boolean;
  /** Minutes left (negative when overdue), rounded towards zero. */
  minutesLeft: number;
}

export function isAwaitingAnswer(status: string): boolean {
  return (ANSWER_STATUSES as readonly string[]).includes(status);
}

export function deadlineState(createdAt: Date, responseMinutes: number, now = new Date()): DeadlineState {
  const deadline = new Date(createdAt.getTime() + responseMinutes * 60_000);
  const minutesLeft = Math.trunc((deadline.getTime() - now.getTime()) / 60_000);
  return { deadline, overdue: now.getTime() > deadline.getTime(), minutesLeft };
}

/** "осталось 12 мин" / "просрочено на 1 ч 05 мин" */
export function deadlineLabel(s: DeadlineState): string {
  const abs = Math.abs(s.minutesLeft);
  const text = abs >= 60 ? `${Math.floor(abs / 60)} ч ${String(abs % 60).padStart(2, "0")} мин` : `${abs} мин`;
  return s.overdue ? `просрочено на ${text}` : `осталось ${text}`;
}
