import type { ReactNode } from 'react';

/** The top row on desktop: what pages through dates, the title, then the page's controls. Phones get PhoneHeader. */
export default function PageHeader({ title, nav, children }: { title: string; nav?: ReactNode; children?: ReactNode }) {
  return (
    <header className="hidden md:flex shrink-0 h-16 items-center gap-4 px-6 border-b border-border">
      {nav}
      <h1 className="flex-1 min-w-0 truncate text-xl font-semibold tracking-tight">{title}</h1>
      {children && <div className="shrink-0 flex items-center gap-3">{children}</div>}
    </header>
  );
}
