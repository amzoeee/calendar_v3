'use client';

import type { ReactNode, Ref } from 'react';
import { X } from 'lucide-react';

// Shared look for the settings page: change a control here, not per section.
export const FIELD =
  'block w-full h-9.5 rounded-lg bg-card border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring';
export const SELECT = `${FIELD} cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`;
export const BUTTON =
  'shrink-0 h-9.5 px-4 rounded-lg bg-secondary border border-border text-sm font-medium text-foreground whitespace-nowrap hover:bg-muted transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
export const QUIET_BUTTON =
  'shrink-0 h-8.5 px-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition cursor-pointer';

/** One category. `id` is what the category list scrolls to. */
export function Section({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} data-settings-section className="scroll-mt-16 lg:scroll-mt-8">
      <div className="flex items-center justify-between min-h-9.5 mb-3.5">
        <h2 className="text-[17px] lg:text-xl font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A titled block inside a category. */
export function Group({
  title,
  action,
  children,
  ref,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} className="border-t border-border pt-5 pb-6 last:pb-0 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm lg:text-[15px] font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

/** A label on the left and its control on the right. */
export function SettingRow({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="border-t border-border min-h-15 py-2.5 flex items-center justify-between gap-4 lg:gap-6">
      <label className="text-sm lg:text-[15px]" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** Fields side by side with their button at the end. On phones a field takes the whole line unless it's `half`. */
export function FieldRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-sm:flex-wrap items-end gap-3 max-sm:*:data-[field=full]:basis-full max-sm:*:data-[field=half]:basis-[34%]">
      {children}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  half = false,
  children,
}: {
  label: string;
  htmlFor?: string;
  /** Shares its line with the next field or button on phones. */
  half?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-field={half ? 'half' : 'full'} className="flex-1 min-w-0 flex flex-col gap-1.5">
      <label className="block text-[13px] text-muted-foreground" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** A linked account or token. */
export function ConnectionRow({ name, detail, children }: { name: string; detail?: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 min-h-13 py-2 pl-3.5 pr-1.5 rounded-[10px] bg-card">
      <span className="min-w-0 max-sm:flex-1 flex flex-col sm:flex-row sm:items-center gap-x-3">
        <span className="text-sm font-medium wrap-anywhere">{name}</span>
        {detail && <span className="text-xs sm:text-[13px] text-muted-foreground">{detail}</span>}
      </span>
      <div className="ml-auto flex items-center gap-1">{children}</div>
    </li>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] text-destructive">
      {children}
    </p>
  ) : null;
}

export function ResultBanner({
  kind,
  text,
  onDismiss,
  dismissLabel,
  ref,
}: {
  kind: 'success' | 'error';
  text: string;
  onDismiss: () => void;
  dismissLabel: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      role="status"
      className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-sm ${
        kind === 'success'
          ? 'border-success/30 bg-success/10 text-success'
          : 'border-destructive/40 bg-destructive/10 text-destructive'
      }`}
    >
      <span className="flex-1">{text}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 mt-0.5 opacity-70 hover:opacity-100 cursor-pointer"
        aria-label={dismissLabel}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
