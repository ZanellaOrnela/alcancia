"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

export type ActionState = { ok: boolean; message: string; nonce?: number } | null;
type Action = (prev: ActionState, data: FormData) => Promise<ActionState>;

export function ActionForm({ action, children, className = "", resetOnSuccess = true }: { action: Action; children: React.ReactNode; className?: string; resetOnSuccess?: boolean }) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form
      action={formAction}
      className={className}
      key={resetOnSuccess && state?.ok ? String(state.nonce ?? state.message) : "form"}
    >
      {children}
      {state && (
        <p role="status" className={`mt-2 text-sm ${state.ok ? "text-oliva" : "text-terracota"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

export function Submit({ children, className = "btn" }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? "Guardando…" : children}
    </button>
  );
}
