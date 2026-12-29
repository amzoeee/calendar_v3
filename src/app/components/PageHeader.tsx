import type { ReactNode } from 'react';

/**
 * The top row on desktop: what pages through dates, the title, then the page's
 * controls. Phones get PhoneHeader. It's a container named `header`, so controls
 * can shrink below `4xl`, as on an upright tablet; `shortTitle` is for when even
 * then the title doesn't fit.
 */
export default function PageHeader({
  title,
  shortTitle,
  nav,
  children,
}: {
  title: string;
  shortTitle?: string;
  nav?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="hidden md:block shrink-0 border-b border-border @container/header">
      <header className="h-16 flex items-center gap-4 px-6 @max-[34rem]/header:gap-2 @max-[34rem]/header:px-4">
        {nav}
        <h1 className="flex-1 min-w-0 truncate text-xl font-semibold tracking-tight">
          {shortTitle ? (
            <>
              <span className="@max-[44rem]/header:hidden">{title}</span>
              <span className="@min-[44rem]/header:hidden">{shortTitle}</span>
            </>
          ) : (
            title
          )}
        </h1>
        {children && <div className="shrink-0 flex items-center gap-3">{children}</div>}
      </header>
    </div>
  );
}
