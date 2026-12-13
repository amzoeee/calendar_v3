'use client';

import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus } from 'lucide-react';
import { type NewTaskDetails, type Priority } from '@/lib/tasks';
import { DEFAULT_REMIND_TIME } from '@/lib/taskSchedule';
import { getBrowserTimeZone } from '@/lib/timezone';
import { parseTaskText, resolveNames } from '@/lib/task-text';
import DateInput from '@/app/components/DateInput';
import TimeInput from '@/app/components/TimeInput';
import { FIELD_CLASS } from '../fieldClass';
import { type BoardSummary, type VisibleBoard, type TaskTag, type ColumnHandlers } from '../types';
import ReminderPicker from './ReminderPicker';
import TagPicker from './TagPicker';
import PriorityPicker from './PriorityPicker';
import VisibilityPicker from './VisibilityPicker';
import ComposerPreview from './ComposerPreview';

/** A column's new-task input, with its expandable deadline/reminder/tags half. */
export default function TaskComposer({
  board,
  boards,
  availableTags,
  addTask,
  newTasksPublic,
  registerComposer,
}: {
  board: VisibleBoard;
  boards: BoardSummary[];
  availableTags: TaskTag[];
  addTask: ColumnHandlers['addTask'];
  newTasksPublic: boolean;
  registerComposer: (boardId: number, el: HTMLInputElement | null) => void;
}) {
  const [composerValue, setComposerValue] = useState('');
  // The composer's expandable half. It applies to one task and then empties
  // itself, so a deadline can never reach a task you didn't set it on.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');
  const [draftAsap, setDraftAsap] = useState(false);
  const [draftTagIds, setDraftTagIds] = useState<number[]>([]);
  const [draftRemindMinutes, setDraftRemindMinutes] = useState<number | null>(null);
  const [draftRemindDays, setDraftRemindDays] = useState<number | null>(null);
  const [draftRemindTime, setDraftRemindTime] = useState(DEFAULT_REMIND_TIME);
  const [draftPriority, setDraftPriority] = useState<Priority>(0);
  const [draftPublic, setDraftPublic] = useState(newTasksPublic);
  // "Not a date" for what's being typed: the date words stay in the title.
  const [datesOff, setDatesOff] = useState(false);
  // When the text was last typed, so "tom" and "in 2 hours" count from then.
  const [typedAt, setTypedAt] = useState(0);

  // The title read the way /tda in Discord reads it: dates, repeats,
  // !priority, #tags and ~list come out of the text.
  const parsed = useMemo(() => {
    if (!composerValue.trim()) return null;
    const text = parseTaskText(composerValue, {
      now: typedAt,
      timeZone: getBrowserTimeZone(),
      dates: !datesOff,
    });
    return { text, names: resolveNames(text, boards, availableTags) };
  }, [composerValue, typedAt, datesOff, boards, availableTags]);
  const typed = parsed?.text;
  const blocked =
    parsed != null && (parsed.names.unknownBoard != null || parsed.names.unknownTags.length > 0 || !parsed.text.title);

  const inputRef = useRef<HTMLInputElement | null>(null);

  // What's set in the panel wins over what was typed; tags add up.
  const composerDetails: NewTaskDetails = {
    dueDate: draftDate || typed?.due?.date || null,
    dueTime: draftDate ? draftTime || null : (typed?.due?.time ?? null),
    asap: draftAsap || (!draftDate && Boolean(typed?.asap)),
    rrule: draftDate || draftAsap ? null : (typed?.rrule ?? null),
    tagIds: [...new Set([...draftTagIds, ...(parsed?.names.tags.map((t) => t.id) ?? [])])],
    priority: draftPriority || typed?.priority || 0,
    remindOffsetMinutes: draftRemindMinutes,
    remindOffsetDays: draftRemindDays,
    remindTimeOfDay: draftRemindDays != null ? draftRemindTime : null,
    isPublic: draftPublic,
  };

  // Spent on the task it was set for. The panel stays open, empty and ready,
  // rather than quietly carrying a deadline onto whatever you type next.
  const clearDetails = () => {
    setDraftDate('');
    setDraftTime('');
    setDraftAsap(false);
    setDraftTagIds([]);
    setDraftRemindMinutes(null);
    setDraftRemindDays(null);
    setDraftRemindTime(DEFAULT_REMIND_TIME);
    setDraftPriority(0);
    setDraftPublic(newTasksPublic);
    setDatesOff(false);
  };

  const closeDetails = () => {
    setDetailsOpen(false);
    clearDetails();
  };

  return (
    <div className="mb-1.5 border-b border-border">
      <div className="flex items-center gap-2.5 px-2 py-1.5">
        <Plus className="h-4 w-4 text-muted-foreground shrink-0" />
        <input
          ref={(el) => {
            inputRef.current = el;
            registerComposer(board.id, el);
          }}
          value={composerValue}
          onChange={(e) => {
            setComposerValue(e.target.value);
            setTypedAt(Date.now());
            if (!e.target.value.trim()) setDatesOff(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // An unknown #tag or ~list is shown below rather than dropped.
              if (!parsed || blocked) return;
              addTask(
                parsed.names.board?.id ?? board.id,
                parsed.text.title,
                null,
                composerDetails,
                board.virtual === 'starred'
              );
              setComposerValue('');
              clearDetails();
            }
            if (e.key === 'Escape') {
              setComposerValue('');
              closeDetails();
              inputRef.current?.blur();
            }
          }}
          /* A list that isn't a list still has to put a new task
             somewhere. It goes to the first list, named here rather than
             left to be discovered. */
          placeholder={board.virtual ? `Add to ${board.targetName}` : 'Add a task'}
          className="flex-1 min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none py-1"
        />
        <button
          onClick={() => (detailsOpen ? closeDetails() : setDetailsOpen(true))}
          aria-expanded={detailsOpen}
          aria-label={detailsOpen ? 'Hide deadline, reminder and tags' : 'Add a deadline, reminder or tags'}
          title="Deadline, reminder and tags"
          className="shrink-0 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
        >
          {detailsOpen ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {parsed && (
        <ComposerPreview
          parsed={parsed.text}
          resolved={parsed.names}
          onNotADate={() => {
            setDatesOff(true);
            inputRef.current?.focus();
          }}
        />
      )}

      {/* Deadline, reminder and tags before the task exists, so the common
          case — "read chapter 4, due Friday, #school" — is one step
          instead of create, open, fill in. */}
      {detailsOpen && (
        <div className="px-2 pb-2 space-y-2">
          <div className="flex gap-1.5 items-center">
            {draftAsap ? (
              <p className="flex-1 min-w-0 text-[10px] text-muted-foreground">
                Due as soon as possible.
              </p>
            ) : (
              <>
                <DateInput
                  value={draftDate}
                  onChange={setDraftDate}
                  aria-label="Deadline for the new task"
                  className={`${FIELD_CLASS} flex-1 min-w-0 cursor-pointer`}
                />
                <TimeInput
                  value={draftTime}
                  disabled={!draftDate}
                  onChange={setDraftTime}
                  aria-label="Time of day for the new task"
                  className={`${FIELD_CLASS} w-[6.25rem] cursor-pointer disabled:opacity-40`}
                />
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setDraftAsap((a) => !a);
                setDraftDate('');
                setDraftTime('');
              }}
              aria-pressed={draftAsap}
              title="Due as soon as possible"
              className={`shrink-0 text-[10px] font-semibold px-1.5 py-1 rounded border transition-colors cursor-pointer ${
                draftAsap
                  ? 'bg-amber-400/15 text-amber-400 border-amber-400/40'
                  : 'text-muted-foreground border-border hover:text-foreground'
              }`}
            >
              ASAP
            </button>
          </div>
          {draftDate && (
            <ReminderPicker
              dueDate={draftDate}
              dueTime={draftTime}
              minutes={draftRemindMinutes}
              days={draftRemindDays}
              remindTime={draftRemindTime}
              onMinutesChange={setDraftRemindMinutes}
              onDaysChange={setDraftRemindDays}
              onRemindTimeChange={setDraftRemindTime}
            />
          )}
          <PriorityPicker value={draftPriority} onChange={setDraftPriority} />
          <VisibilityPicker value={draftPublic} onChange={setDraftPublic} />
          <TagPicker all={availableTags} selected={draftTagIds} onChange={setDraftTagIds} />
        </div>
      )}
    </div>
  );
}
