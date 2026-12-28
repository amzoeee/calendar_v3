import type { ReactNode } from 'react';

/**
 * The top row on desktop: what pages through dates, the title, then the page's
 * controls. Phones get PhoneHeader. With `stacks`, the controls move to a second
 * row when it's narrow, as on an upright tablet.
 */
export default function PageHeader({
  title,
  nav,
  stacks = false,
  children,
}: {
  title: string;
  nav?: ReactNode;
  stacks?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="hidden md:block shrink-0 border-b border-border @container/header">
      <header
        className={`h-16 flex items-center gap-4 px-6 ${
          stacks ? '@max-4xl/header:h-auto @max-4xl/header:flex-wrap @max-4xl/header:gap-y-2.5 @max-4xl/header:py-3' : ''
        }`}
      >
        {nav}
        <h1 className="flex-1 min-w-0 truncate text-xl font-semibold tracking-tight">{title}</h1>
        {children && (
          <div className={`shrink-0 flex items-center gap-3 ${stacks ? '@max-4xl/header:w-full' : ''}`}>{children}</div>
        )}
      </header>
    </div>
  );
}
