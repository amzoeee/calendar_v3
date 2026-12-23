import { getSession, SIGNED_OUT_PATH } from '@/lib/auth';
import { isAdmin } from '@/lib/admin';
import { db } from '@/db';
import { events, tasks } from '@/db/schema';
import { eq, and, sql, isNotNull, isNull, lte } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import Link from 'next/link';
import MiniCalendar from '@/app/components/MiniCalendar';
import SidebarNav from '@/app/components/SidebarNav';
import SidebarShell from '@/app/components/SidebarShell';
import { isSidebarCollapsed, SIDEBAR_COOKIE } from '@/app/components/sidebarState';
import { CALENDAR_VIEW_COOKIE, parseCalendarView } from '@/app/components/calendarView';
import MobileTabBar from '@/app/components/MobileTabBar';
import MobileProfileMenu from '@/app/components/MobileProfileMenu';
import TimezoneSync from '@/app/components/TimezoneSync';
import PageViewTracker from '@/app/components/PageViewTracker';
import { ConfirmProvider } from '@/app/components/ConfirmDialog';
import { UndoProvider } from '@/app/components/UndoToast';
import PendingSync from '@/features/import/components/PendingSync';
import PendingBanner from '@/features/import/components/PendingBanner';
import CalendarOnly from '@/app/components/CalendarOnly';
import TodaySoFar from '@/app/components/TodaySoFar';
import ImportLogPanel from '@/app/components/ImportLogPanel';
import WeekdaysOnlyToggle from '@/features/stats/components/WeekdaysOnlyToggle';
import { getEventsOverlapping } from '@/features/events/server/queries';
import { getTags } from '@/features/tags/server/queries';
import { getSubtagDisplay } from '@/lib/server-tags';
import { todayForViewer, getViewerTimeZone } from '@/lib/server-timezone';
import { getWeekStart } from '@/lib/server-week';
import { dbStringToUtcMillis, dayStrOfInstant, shiftDateStr } from '@/lib/timezone';
import {
  LogOut,
  Settings,
  Shield,
} from 'lucide-react';
import { logoutAction } from '@/features/auth/server/actions';

const PROFILE_BUTTON =
  'h-9 w-9 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export default async function DashboardLayout({ children }: DashboardLayoutProps) {
  const session = await getSession();
  if (!session) {
    redirect(SIGNED_OUT_PATH);
  }

  // Get pending count
  const pendingCountResult = await db
    .select({ count: sql<number>`count(*)` })
    .from(events)
    .where(and(eq(events.userId, session.userId), eq(events.isPending, 1)));
  const pendingCount = pendingCountResult[0]?.count || 0;

  const todayStr = await todayForViewer();
  const weekStart = await getWeekStart();
  const calendarView = parseCalendarView((await cookies()).get(CALENDAR_VIEW_COOKIE)?.value);

  // Tasks due today, overdue or ASAP, for the badge on the Tasks tab.
  // Deadlines are Pacific strings but "today" is the viewer's day, so the
  // query casts a wide net by one day on each side and the exact comparison
  // happens per row in the viewer's own timezone — the same shape the stats
  // page uses for the same reason.
  const viewerTimeZone = await getViewerTimeZone();
  const dueRows = await db
    .select({ dueDatetime: tasks.dueDatetime })
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, session.userId),
        isNull(tasks.completedAt),
        isNotNull(tasks.dueDatetime),
        lte(tasks.dueDatetime, `${shiftDateStr(todayStr, 1)} 23:59:59`)
      )
    );
  // ASAP counts as due now.
  const [{ asapCount }] = await db
    .select({ asapCount: sql<number>`count(*)` })
    .from(tasks)
    .where(
      and(eq(tasks.userId, session.userId), isNull(tasks.completedAt), eq(tasks.dueAsap, 1))
    );
  const dueCount =
    asapCount +
    dueRows.filter(
      (r) => dayStrOfInstant(dbStringToUtcMillis(r.dueDatetime!), viewerTimeZone) <= todayStr
    ).length;

  // Today's events for the sidebar strip. Stored times are Pacific strings, so
  // the range is padded a day each way and the client keeps the viewer's today.
  const todayEvents = await getEventsOverlapping(
    session.userId,
    `${shiftDateStr(todayStr, -1)} 00:00:00`,
    `${shiftDateStr(todayStr, 1)} 23:59:59`
  );
  const tags = await getTags(session.userId);
  const subtagDisplay = await getSubtagDisplay();

  return (
    <div className="flex h-dvh bg-background text-foreground overflow-hidden">
      <TimezoneSync />
      <PageViewTracker />
      <PendingSync count={pendingCount} />
      {/* Sidebar (desktop only — MobileTabBar covers navigation on small screens) */}
      <SidebarShell
        initialCollapsed={isSidebarCollapsed((await cookies()).get(SIDEBAR_COOKIE)?.value)}
        footer={
          <div className="shrink-0 h-16 px-4 border-t border-border flex items-center gap-1 group-data-[collapsed=true]/sidebar:h-auto group-data-[collapsed=true]/sidebar:py-3 group-data-[collapsed=true]/sidebar:flex-col">
            <div className="h-8 w-8 rounded-full bg-secondary flex items-center justify-center text-sm font-semibold uppercase shrink-0">
              {session.username[0]}
            </div>
            <p className="flex-1 min-w-0 ml-2 text-sm font-medium truncate group-data-[collapsed=true]/sidebar:hidden">{session.username}</p>
            {isAdmin(session.username) && (
              <Link href="/admin" aria-label="Admin" title="Admin" className={PROFILE_BUTTON}>
                <Shield className="h-[18px] w-[18px]" />
              </Link>
            )}
            <Link href="/settings" aria-label="Settings" title="Settings" className={PROFILE_BUTTON}>
              <Settings className="h-[18px] w-[18px]" />
            </Link>
            <form action={logoutAction}>
              <button type="submit" aria-label="Sign out" title="Sign out" className={`${PROFILE_BUTTON} cursor-pointer`}>
                <LogOut className="h-[18px] w-[18px]" />
              </button>
            </form>
          </div>
        }
      >
        {/* Navigation (preserves the currently-viewed date across views) */}
        <SidebarNav todayStr={todayStr} calendarView={calendarView} dueCount={dueCount} />

        <div className="group-data-[collapsed=true]/sidebar:hidden">
          {/* Mini month calendar for quick day navigation */}
          <MiniCalendar weekStart={weekStart} />

          <WeekdaysOnlyToggle className="mx-5 mt-4" />

          <CalendarOnly>
            <div className="mx-3 mt-5 pt-5 pb-6 border-t border-border space-y-6">
              <TodaySoFar events={todayEvents} tags={tags} subtagDisplay={subtagDisplay} />
              <ImportLogPanel />
            </div>
          </CalendarOnly>
        </div>
      </SidebarShell>

      {/* Main Content Pane */}
      <UndoProvider>
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* Mobile top bar (desktop uses the sidebar logo instead) */}
          <div className="md:hidden h-14 flex items-center justify-between px-4 border-b border-border shrink-0 glass-panel">
            <span className="text-base font-semibold tracking-tight text-foreground">trackurtime</span>
            <MobileProfileMenu username={session.username} isAdmin={isAdmin(session.username)} logoutAction={logoutAction} />
          </div>

          {pendingCount > 0 && <PendingBanner count={pendingCount} todayStr={todayStr} />}

          {/* Page Content */}
          <main className="flex-1 overflow-y-auto relative flex flex-col min-w-0 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
            <ConfirmProvider>{children}</ConfirmProvider>
          </main>
        </div>
      </UndoProvider>

      <MobileTabBar todayStr={todayStr} dueCount={dueCount} />
    </div>
  );
}
