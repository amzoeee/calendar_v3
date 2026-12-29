import Link from 'next/link';
import type { ReactNode } from 'react';

/** One line of the top section: a linked label, a bar, and its hours. */
export default function PeriodRow({
  href,
  label,
  total,
  current,
  compact = false,
  children,
}: {
  href: string;
  label: string;
  total: string;
  current: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 md:gap-4">
      <Link
        href={href}
        className={`w-12 md:w-18 shrink-0 whitespace-nowrap hover:text-foreground hover:underline underline-offset-4 ${
          compact ? 'text-xs' : 'text-xs md:text-[13px]'
        } ${current ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
      >
        {label}
      </Link>
      <div className={`relative flex-1 min-w-0 bg-card overflow-hidden ${compact ? 'h-4 rounded' : 'h-8.5 rounded-md'}`}>
        {children}
      </div>
      <span className={`w-11 md:w-16 shrink-0 text-right font-semibold ${compact ? 'text-xs' : 'text-[13px] md:text-sm'}`}>{total}</span>
    </div>
  );
}
