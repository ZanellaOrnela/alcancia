"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

export type ActionState = { ok: boolean; message: string; nonce?: number } | null;
type Action = (prev: ActionState, data: FormData) => Promise<ActionState>;

export function ActionForm({ action, children, className = "", resetOnSuccess = true }: { action: Action; children: React.ReactNode; className?: string; resetOnSuccess?: boolean }) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className={className} key={resetOnSuccess && state?.ok ? String(state.nonce ?? state.message) : "form"}>
      {children}
      {state && state.message && (
        <p role="status" className={`col-span-full mt-1 text-sm ${state.ok ? "text-menta-honda" : "text-coral-hondo"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

export function Submit({ children, className = "boton" }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? "Guardando…" : children}
    </button>
  );
}
