'use client';

import { usePathname } from 'next/navigation';
import PhoneHeader from './PhoneHeader';

// Every other page draws its own phone header.
const TITLES: Record<string, string> = { tasks: 'Tasks', admin: 'Admin' };

/** The phone header for pages that don't have controls of their own. */
export default function PhoneTopBar() {
  const title = TITLES[usePathname().split('/')[1]];
  return title ? (
    <div className="md:hidden border-b border-border">
      <PhoneHeader title={title} search={false} />
    </div>
  ) : null;
}
