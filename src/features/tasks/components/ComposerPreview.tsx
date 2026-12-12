'use client';

import { CalendarClock, Flag, List, Repeat, X } from 'lucide-react';
import { type ParsedTaskText } from '@/lib/task-text';
import { formatDue } from '@/lib/taskSchedule';
import { PRIORITY_LABELS } from '@/lib/tasks';
import { asPriority, PRIORITY_TEXT } from '../priority';
import { type BoardSummary, type TaskTag } from '../types';

/**
 * What typing "essay fri 5pm !h #reading" will set, under the composer, before
 * Enter. Nothing shows until the text carries something besides a title.
 */
export default function ComposerPreview({
  parsed,
  resolved,
  onNotADate,
}: {
  parsed: ParsedTaskText;
  resolved: { board: BoardSummary | null; tags: TaskTag[]; unknownBoard: string | null; unknownTags: string[] };
  onNotADate: () => void;
}) {
  const priority = asPriority(parsed.priority);
  const dated = parsed.due != null || parsed.asap;
  const anything =
    dated || priority > 0 || resolved.board || resolved.tags.length > 0 || resolved.unknownBoard || resolved.unknownTags.length > 0;
  if (!anything) return null;

  return (
    <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 pl-[34px] pr-2 pb-2 text-[10px] leading-none">
      {dated && (
        <span className="flex items-center gap-1 text-foreground">
          <CalendarClock className="h-2.5 w-2.5" />
          {parsed.asap ? 'ASAP' : dueLabel(parsed.due!)}
          {parsed.repeatLabel && (
            <>
              <Repeat className="h-2.5 w-2.5 ml-1" />
              {parsed.repeatLabel}
            </>
          )}
          <button
            type="button"
            onClick={onNotADate}
            aria-label={`Not a date: keep “${parsed.dateText}” in the title`}
            title={`Not a date: keep “${parsed.dateText}” in the title`}
            className="-my-1 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {priority > 0 && (
        <span className="flex items-center gap-1 text-foreground">
          <Flag className={`h-2.5 w-2.5 ${PRIORITY_TEXT[priority]}`} fill="currentColor" />
          {PRIORITY_LABELS[priority]}
        </span>
      )}
      {resolved.board && (
        <span className="flex items-center gap-1 text-foreground">
          <List className="h-2.5 w-2.5" />
          {resolved.board.name}
        </span>
      )}
      {resolved.tags.map((t) => (
        <span key={t.id} className="flex items-center gap-1 text-foreground">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
          {t.name}
        </span>
      ))}
      {resolved.unknownBoard && <span className="text-red-400">No list called “{resolved.unknownBoard}”</span>}
      {resolved.unknownTags.map((name) => (
        <span key={name} className="text-red-400">
          No task tag called “{name}”
        </span>
      ))}
      {!parsed.title && <span className="text-red-400">Add what the task is</span>}
    </div>
  );
}

/** The typed date as the task's chip will read it, on this browser's clock. */
function dueLabel(due: { date: string; time: string | null }): string {
  const [y, m, d] = due.date.split('-').map(Number);
  const [h, min] = (due.time ?? '00:00').split(':').map(Number);
  return formatDue(new Date(y, m - 1, d, h, min), due.time != null, new Date());
}
