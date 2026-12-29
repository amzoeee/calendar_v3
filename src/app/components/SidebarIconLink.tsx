'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SIDEBAR_ICON_BUTTON } from './sidebarStyles';

/** An icon link in the sidebar's footer, lit while its page is open. */
export default function SidebarIconLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`${SIDEBAR_ICON_BUTTON} ${active ? 'bg-secondary text-foreground' : 'text-muted-foreground'}`}
    >
      {children}
    </Link>
  );
}
