'use client';

import { useRouter } from 'next/navigation';
import Select from '@/app/components/Select';
import { SUBTAG_DISPLAY_COOKIE, type SubtagDisplay } from '@/lib/tags';
import { WEEK_START_COOKIE, WEEK_START_LABELS, WEEK_START_OPTIONS, type WeekStart } from '@/lib/week';
import { Section, SELECT, SettingRow } from '../controls';

const SUBTAG_DISPLAY_LABELS: Record<SubtagDisplay, string> = {
  child: 'Subtag',
  parent: 'Parent tag',
};

export default function CalendarSection({ weekStart, subtagDisplay }: { weekStart: WeekStart; subtagDisplay: SubtagDisplay }) {
  const router = useRouter();

  // Cookies, because the server reads both before the client runs.
  const savePreference = (cookie: string, value: string | number) => {
    document.cookie = `${cookie}=${value}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  };

  return (
    <Section id="calendar" title="Calendar">
      <SettingRow label="Week starts on" htmlFor="week-start">
        <div className="w-40 sm:w-50 shrink-0">
          <Select<WeekStart>
            id="week-start"
            value={weekStart}
            onChange={(v) => savePreference(WEEK_START_COOKIE, v)}
            className={SELECT}
            options={WEEK_START_OPTIONS.map((day) => ({ value: day, label: WEEK_START_LABELS[day] }))}
          />
        </div>
      </SettingRow>
      <SettingRow label="Color subtagged events by" htmlFor="subtag-display">
        <div className="w-40 sm:w-50 shrink-0">
          <Select<SubtagDisplay>
            id="subtag-display"
            value={subtagDisplay}
            onChange={(v) => savePreference(SUBTAG_DISPLAY_COOKIE, v)}
            className={SELECT}
            options={(['child', 'parent'] as const).map((v) => ({ value: v, label: SUBTAG_DISPLAY_LABELS[v] }))}
          />
        </div>
      </SettingRow>
    </Section>
  );
}
