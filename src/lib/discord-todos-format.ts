// How a task's deadline reads in Discord, on the linked person's own
// calendar. Pure, so it can be tested without a database.

import { convertDbString, SERVER_TIMEZONE, shiftDateStr } from './timezone';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "17:30" -> "5:30pm", "09:00" -> "9am". */
export function clockLabel(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const hour = h % 12 || 12;
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** "Today", "Tomorrow", "Fri", "Dec 20", "Jan 3 2028", from "YYYY-MM-DD". */
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === shiftDateStr(today, 1)) return 'Tomorrow';
  if (date === shiftDateStr(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  if (date > today && date < shiftDateStr(today, 7)) return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${MONTHS[m - 1]} ${d}${y !== Number(today.slice(0, 4)) ? ` ${y}` : ''}`;
}

export interface DueView {
  label: string;
  overdue: boolean;
}

/**
 * A stored deadline (Pacific wall clock) as it reads in `timeZone`.
 * `nowLocal` is "YYYY-MM-DD HH:MM" there. A date-only deadline is overdue
 * from the next day; a timed one from its minute.
 */
export function dueView(
  task: { dueDatetime: string | null; dueHasTime: number; dueAsap: number },
  timeZone: string,
  nowLocal: string,
): DueView | null {
  if (task.dueAsap) return { label: 'ASAP', overdue: false };
  if (!task.dueDatetime) return null;
  const local = convertDbString(task.dueDatetime, SERVER_TIMEZONE, timeZone);
  const date = local.slice(0, 10);
  const time = local.slice(11, 16);
  const today = nowLocal.slice(0, 10);
  const label = dayLabel(date, today) + (task.dueHasTime ? ` ${clockLabel(time)}` : '');
  const overdue = task.dueHasTime ? `${date} ${time}` < nowLocal : date < today;
  return { label, overdue };
}

export interface TodoSortKey {
  priority: number;
  dueAsap: number;
  dueDatetime: string | null;
  number: number | null;
}

/**
 * The list's order: most important first, then ASAP, then soonest deadline,
 * then undated. Ties go by number, with ticked-off lines (no number) last.
 */
export function compareTodoRows(a: TodoSortKey, b: TodoSortKey): number {
  return (
    b.priority - a.priority ||
    b.dueAsap - a.dueAsap ||
    (a.dueDatetime && b.dueDatetime ? a.dueDatetime.localeCompare(b.dueDatetime) : a.dueDatetime ? -1 : b.dueDatetime ? 1 : 0) ||
    (a.number ?? Infinity) - (b.number ?? Infinity)
  );
}
