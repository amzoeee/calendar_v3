'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import SearchButton from '@/features/search/SearchButton';
import { usePhoneShell } from './PhoneShell';
import { PHONE_TITLE } from './styles';

/** The top row on phones: a title, the page's own controls, event search, and the way to Settings. */
export default function PhoneHeader({
  title,
  search = true,
  children,
}: {
  title: ReactNode;
  search?: boolean;
  children?: ReactNode;
}) {
  const { username, tags, subtagDisplay } = usePhoneShell();
  return (
    <div className="md:hidden shrink-0 h-13 flex items-center gap-0.5 pl-2 pr-3">
      <div className="flex-1 min-w-0 flex items-center">
        {typeof title === 'string' ? (
          <h1 className={`pl-2 truncate ${PHONE_TITLE}`}>{title}</h1>
        ) : (
          title
        )}
      </div>
      {children}
      {search && <SearchButton tags={tags} subtagDisplay={subtagDisplay} />}
      <Link
        href="/settings"
        aria-label="Settings"
        className="shrink-0 ml-1 h-8 w-8 rounded-full bg-muted grid place-items-center text-[13px] font-semibold uppercase"
      >
        {username[0]}
      </Link>
    </div>
  );
}
