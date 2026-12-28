'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PHONE_ICON_BUTTON } from '@/app/components/phone/phoneIconButton';

/** Settings has no tab of its own on phones, so this goes back to where it was opened. */
export default function PhoneSettingsHeader() {
  const router = useRouter();
  const back = () => (window.history.length > 1 ? router.back() : router.push('/'));
  return (
    <header className="md:hidden shrink-0 h-13 flex items-center gap-1 px-1.5">
      <button type="button" onClick={back} aria-label="Back" className={PHONE_ICON_BUTTON}>
        <ArrowLeft className="h-5 w-5" />
      </button>
      <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
    </header>
  );
}
