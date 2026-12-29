import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { parsePeriod, parseDateStr } from '@/features/stats/period';
import { getStats } from '@/features/stats/server/getStats';
import { parseTrendWeeks, TREND_WEEKS_COOKIE } from '@/features/stats/trend';
import { parseWeekdaysOnly, WEEKDAYS_ONLY_COOKIE } from '@/features/stats/weekdaysOnly';
import { getTags } from '@/features/tags/server/queries';
import { getSession, SIGNED_OUT_PATH } from '@/lib/auth';
import { getViewerTimeZone, todayForViewer } from '@/lib/server-timezone';
import { getWeekStart } from '@/lib/server-week';
import { HOURS_MODE_COOKIE, parseHoursMode } from '@/lib/tagHours';
import StatsClient from './StatsClient';

interface PageProps {
  params: Promise<{ date: string }>;
  searchParams: Promise<{ period?: string }>;
}

const isRealDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(parseDateStr(date).getTime());

export default async function StatsPage({ params, searchParams }: PageProps) {
  const session = await getSession();
  if (!session) redirect(SIGNED_OUT_PATH);

  const { date } = await params;
  const search = await searchParams;
  const today = await todayForViewer();
  if (!isRealDate(date)) redirect(`/stats/${today}`);

  const period = parsePeriod(search.period);
  const weekStart = await getWeekStart();
  const cookieStore = await cookies();
  const weekdaysOnly = parseWeekdaysOnly(cookieStore.get(WEEKDAYS_ONLY_COOKIE)?.value);

  const stats = await getStats({
    userId: session.userId,
    date,
    period,
    weekStart,
    weekdaysOnly,
    today,
    timeZone: await getViewerTimeZone(),
  });

  return (
    <StatsClient
      date={date}
      period={period}
      weekdaysOnly={weekdaysOnly}
      weekStart={weekStart}
      today={today}
      stats={stats}
      tags={await getTags(session.userId)}
      initialHoursMode={parseHoursMode(cookieStore.get(HOURS_MODE_COOKIE)?.value)}
      initialTrendWeeks={parseTrendWeeks(cookieStore.get(TREND_WEEKS_COOKIE)?.value)}
    />
  );
}
