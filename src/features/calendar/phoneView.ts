'use client';

import { useState } from 'react';
import { PHONE_WEEK_COOKIE, parsePhoneWeekLayout, type PhoneWeekLayout } from './phoneWeekCookie';

export type { PhoneView, PhoneWeekLayout } from './phoneWeekCookie';

export function savePhoneWeekLayout(layout: PhoneWeekLayout) {
  document.cookie = `${PHONE_WEEK_COOKIE}=${layout}; path=/; max-age=31536000; samesite=lax`;
}

/** List or Week. Read from the cookie when it can be: back/forward reuses an older render's `initial`. */
export function usePhoneWeekLayout(initial: PhoneWeekLayout) {
  const [layout, setLayout] = useState<PhoneWeekLayout>(() => {
    if (typeof document === 'undefined') return initial;
    return parsePhoneWeekLayout(document.cookie.match(new RegExp(`(?:^|; )${PHONE_WEEK_COOKIE}=(\\w+)`))?.[1]);
  });
  const change = (next: PhoneWeekLayout) => {
    savePhoneWeekLayout(next);
    setLayout(next);
  };
  return [layout, change] as const;
}
