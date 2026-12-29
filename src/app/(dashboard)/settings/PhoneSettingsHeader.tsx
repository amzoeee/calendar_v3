'use client';

import { ChevronLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PHONE_ICON_BUTTON, PHONE_TITLE } from '@/app/components/phone/styles';

/** Settings has no tab of its own on phones, so this goes back to where it was opened. */
export default function PhoneSettingsHeader() {
  const router = useRouter();
  const back = () => (window.history.length > 1 ? router.back() : router.push('/'));
  return (
    <header className="md:hidden shrink-0 h-13 flex items-center gap-1 px-1.5">
      <button type="button" onClick={back} aria-label="Back" className={PHONE_ICON_BUTTON}>
        <ChevronLeft className="h-5.5 w-5.5" />
      </button>
      <h1 className={PHONE_TITLE}>Settings</h1>
    </header>
  );
}
