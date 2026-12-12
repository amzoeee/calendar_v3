import { type Priority } from '@/lib/tasks';

// Red, orange and blue, the colours Todoist uses, so the Discord list's
// 🔴 🟠 🔵 and the web read the same. Kept clear of amber, which already
// means "today" and "starred".
export const PRIORITY_TEXT: Record<Priority, string> = {
  0: 'text-muted-foreground',
  1: 'text-sky-400',
  2: 'text-orange-400',
  3: 'text-red-400',
};

/** The completion circle of an open task, tinted by priority. */
export const PRIORITY_RING: Record<Priority, string> = {
  0: 'border-muted-foreground hover:border-foreground',
  1: 'border-sky-400 bg-sky-400/10 hover:bg-sky-400/20',
  2: 'border-orange-400 bg-orange-400/10 hover:bg-orange-400/20',
  3: 'border-red-400 bg-red-400/10 hover:bg-red-400/20',
};

export function asPriority(value: number): Priority {
  return value === 1 || value === 2 || value === 3 ? value : 0;
}
