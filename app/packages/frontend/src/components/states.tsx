import type { ReactNode } from 'react';

/**
 * The states every data-backed list has to handle, in one place.
 *
 * These exist because "it works" and "it works when the list is empty, the network is
 * down, or the user has no rows yet" are different bars, and the second one is what
 * ships. Each has a deliberate shape: empty is inviting, error is actionable, loading
 * holds layout instead of collapsing it.
 */

export function LoadingState({ rows = 3 }: { readonly rows?: number }) {
  return (
    <div
      className="space-y-300"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-1200 animate-pulse rounded-2xl bg-muted"
        />
      ))}
    </div>
  );
}

export interface EmptyStateProps {
  readonly title: string;
  /** One line on what this list is for, or how to add the first item. */
  readonly hint?: string;
  readonly action?: ReactNode;
}

export function EmptyState({ title, hint, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-200 rounded-3xl border border-dashed border-border bg-card/60 px-600 py-1000 text-center">
      <p className="font-heading text-400 leading-400 font-semibold">{title}</p>
      {hint ? <p className="max-w-md text-300 leading-400 text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-300">{action}</div> : null}
    </div>
  );
}

export interface ErrorStateProps {
  readonly message: string;
  readonly onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-300 rounded-2xl border border-danger/40 bg-danger/10 px-400 py-300 text-foreground"
    >
      <span aria-hidden="true" className="mt-100-nudge">
        ⚠️
      </span>
      <div className="min-w-0 flex-1 text-300 leading-400">
        <p className="font-semibold text-danger">That didn't work</p>
        <p className="mt-100-nudge">{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-md px-200 py-100 text-200 font-semibold text-danger underline underline-offset-2"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

/**
 * Confirmation for an irreversible action.
 *
 * Deliberately requires the caller to name the thing being deleted: "Delete this
 * item?" is a prompt people click through without reading.
 */
export interface ConfirmDeleteProps {
  readonly label: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly pending?: boolean;
}

export function ConfirmDelete({
  label,
  onConfirm,
  onCancel,
  pending,
}: ConfirmDeleteProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={`Delete ${label}`}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-red-400/60 bg-red-50 px-4 py-3 text-sm dark:border-red-500/40 dark:bg-red-950/40"
    >
      <span className="flex-1">
        Delete <strong>{label}</strong>? This can't be undone.
      </span>
      <button
        type="button"
        onClick={onCancel}
        disabled={pending}
        className="rounded px-3 py-1 font-medium disabled:opacity-50"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={pending}
        className="rounded bg-red-600 px-3 py-1 font-medium text-white disabled:opacity-50"
      >
        {pending ? 'Deleting…' : 'Delete'}
      </button>
    </div>
  );
}
