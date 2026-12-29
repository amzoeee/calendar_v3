'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { iconButton } from './buttonStyles';

/** An icon link in the sidebar's footer, lit while its page is open. */
export default function SidebarIconLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`${iconButton('md', active ? 'strong' : 'quiet')} ${active ? 'bg-secondary' : ''}`}
    >
      {children}
    </Link>
  );
}
