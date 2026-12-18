'use client';

import { usePathname } from 'next/navigation';

/** Renders its children only on the Day and Week calendar pages. */
export default function CalendarOnly({ children }: { children: React.ReactNode }) {
  const root = usePathname().split('/')[1];
  return root === 'calendar' || root === 'weekly' ? <>{children}</> : null;
}
