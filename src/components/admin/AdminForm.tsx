"use client";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import type { ActionState } from "@/server/admin/action-state";
import { Button, type ButtonVariant } from "../ui/Button";
import { Icon } from "../icons";
import { cn } from "../ui/cn";

/** Form bound to a guarded server action, with pending state and a result message. */
export function AdminForm({
  action,
  children,
  submitLabel = "Сохранить",
  submitVariant = "primary",
  className,
  resetOnSuccess = false,
  confirm,
  inline = false,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  children?: ReactNode;
  submitLabel?: string;
  submitVariant?: ButtonVariant;
  className?: string;
  resetOnSuccess?: boolean;
  confirm?: string;
  inline?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, { ok: false });
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      aria-busy={pending || undefined}
      data-pending={pending || undefined}
      className={cn("sal-admin-form", inline ? "flex flex-wrap items-end gap-2" : "flex flex-col gap-4", className)}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      <div className={cn("flex flex-wrap items-center gap-3", inline ? "" : "pt-1")}>
        <Button type="submit" loading={pending} variant={submitVariant} size={inline ? "sm" : "md"}>
          {submitLabel}
        </Button>
        {/* One live region for the result. While the request runs the button shows a spinner and the previous result
            gives way to «Выполняется…»; the answer then appears with a short animation, even when its text is the
            same as last time («Сохранено» twice in a row), so the operator sees that the action was done. */}
        {pending || state.message ? (
          <p role="status" className="text-sm">
            {pending ? (
              <span key="busy" className="sal-admin-status flex items-center gap-1.5 text-muted">
                Выполняется…
              </span>
            ) : (
              <span
                key="done"
                className={cn(
                  "sal-admin-status flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 font-medium",
                  state.ok ? "bg-brand-50 text-brand-700" : "bg-accent-50 text-accent-600",
                )}
              >
                <Icon name={state.ok ? "checkCircle" : "alert"} size={16} />
                {state.message}
              </span>
            )}
          </p>
        ) : null}
      </div>
      {!pending && state.errors && Object.keys(state.errors).length ? (
        <ul className="sal-admin-status list-disc pl-5 text-sm text-accent-600">
          {Object.entries(state.errors).map(([k, v]) => (
            <li key={k}>
              <span className="font-mono text-xs">{k}</span>: {v}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
