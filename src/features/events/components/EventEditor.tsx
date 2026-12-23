'use client';

import type { ReactNode, RefObject } from 'react';
import { X } from 'lucide-react';
import DateInput from '@/app/components/DateInput';
import TagSelect from '@/app/components/TagSelect';
import TimeInput from '@/app/components/TimeInput';
import type { EventEditorState } from '../useEventEditor';

interface Tag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  scope: string;
}

const SIZES = {
  popover: { row: 'grid grid-cols-[2.75rem_minmax(0,1fr)] gap-3', label: 'pt-2', text: 'text-[13px]', height: 'h-8.5', date: 'w-24', time: 'w-20' },
  sheet: { row: 'space-y-1.5', label: 'block', text: 'text-sm', height: 'h-10', date: 'w-27', time: 'w-22' },
};

const FIELD =
  'rounded-lg bg-card border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring';
const BUTTON = 'rounded-lg font-medium cursor-pointer transition';

function EditorFields({ editor, tags, size }: { editor: EventEditorState; tags: Tag[]; size: keyof typeof SIZES }) {
  const s = SIZES[size];
  const { fields, setField, setWhen } = editor;
  const tagColor = tags.find((t) => t.name === fields.tag)?.color;
  const small = `${FIELD} ${s.height} px-1.5 text-center`;

  const row = (label: string, control: ReactNode) => (
    <div className={s.row}>
      <span className={`${s.label} text-muted-foreground`}>{label}</span>
      {control}
    </div>
  );

  return (
    <div className={`space-y-3.5 ${s.text}`}>
      <input
        type="text"
        required
        autoFocus={editor.isNew}
        value={fields.title}
        onChange={(e) => setField('title', e.target.value)}
        placeholder="Add a title"
        aria-label="Title"
        className="block w-full pb-2 text-[17px] font-semibold bg-transparent border-b border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-ring"
      />

      <div className="space-y-2.5">
        {row(
          'Tag',
          <div className="relative">
            <span
              className="absolute left-3 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-[3px] bg-border pointer-events-none"
              style={tagColor ? { backgroundColor: tagColor } : undefined}
            />
            <TagSelect
              tags={tags}
              value={fields.tag}
              onChange={(v) => setField('tag', v)}
              emptyLabel="No tag"
              className={`${FIELD} ${s.height} ${s.text} w-full pl-7.5 pr-2.5 cursor-pointer`}
            />
          </div>,
        )}
        {row(
          'When',
          <div className="flex flex-wrap items-center gap-1.5">
            <DateInput
              aria-label="Start date"
              value={fields.startDate}
              onChange={(v) => setWhen('startDate', v)}
              className={`${small} ${s.date}`}
            />
            <TimeInput
              aria-label="Start time"
              value={fields.startTime}
              onChange={(v) => setWhen('startTime', v)}
              className={`${small} ${s.time}`}
            />
            <span className="text-muted-foreground">–</span>
            {/* Only when it ends on another day. */}
            {fields.endDate !== fields.startDate && (
              <DateInput
                aria-label="End date"
                value={fields.endDate}
                onChange={(v) => setWhen('endDate', v)}
                className={`${small} ${s.date}`}
              />
            )}
            <TimeInput
              aria-label="End time"
              value={fields.endTime}
              onChange={(v) => setWhen('endTime', v)}
              className={`${small} ${s.time}`}
            />
          </div>,
        )}
        {row(
          'Notes',
          <textarea
            value={fields.desc}
            onChange={(e) => setField('desc', e.target.value)}
            placeholder="Add notes"
            aria-label="Notes"
            rows={3}
            className={`${FIELD} block w-full px-2.5 py-2 resize-none`}
          />,
        )}
      </div>

      <div className="flex items-center gap-2 pt-0.5">
        {!editor.isNew && (
          <>
            <button type="button" onClick={editor.remove} className={`${BUTTON} ${s.height} px-2.5 btn-destructive`}>
              Delete
            </button>
            <button
              type="button"
              onClick={editor.copy}
              className={`${BUTTON} ${s.height} px-2.5 text-muted-foreground hover:bg-secondary hover:text-foreground`}
            >
              Duplicate
            </button>
          </>
        )}
        <button
          type="button"
          onClick={editor.close}
          className={`${BUTTON} ${s.height} ml-auto px-3.5 border border-border text-foreground hover:bg-muted`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={editor.save}
          className={`${BUTTON} ${s.height} px-4 font-semibold bg-primary text-primary-foreground hover:brightness-110`}
        >
          Save
        </button>
      </div>
    </div>
  );
}

/**
 * The event editor: a popover on desktop (positioned by useEditorPlacement
 * through `popoverRef`) and a bottom sheet on mobile.
 */
export default function EventEditor({
  editor,
  tags,
  popoverRef,
}: {
  editor: EventEditorState;
  tags: Tag[];
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  if (!editor.isOpen) return null;
  const heading = editor.isNew ? 'New event' : 'Edit event';

  return (
    <>
      {/* Width matches OVERLAY_WIDTH. */}
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={heading}
        data-event-editor
        className="hidden md:block fixed w-95 p-4.5 bg-popover border border-border rounded-xl shadow-2xl z-50 text-left"
      >
        <EditorFields editor={editor} tags={tags} size="popover" />
      </div>

      <div className="md:hidden fixed inset-0 z-50 flex items-end">
        <div className="absolute inset-0 bg-black/60" onClick={editor.close} />
        <div
          role="dialog"
          aria-label={heading}
          data-event-editor
          className="relative w-full max-h-[85vh] overflow-y-auto bg-popover border-t border-border rounded-t-2xl p-5 pb-8 space-y-4"
        >
          <div className="w-9 h-1 rounded-full bg-muted mx-auto" />
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{heading}</h2>
            <button
              type="button"
              onClick={editor.close}
              className="p-1 rounded text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <EditorFields editor={editor} tags={tags} size="sheet" />
        </div>
      </div>
    </>
  );
}
