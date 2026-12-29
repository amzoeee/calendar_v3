'use client';

import CheckMark from '@/app/components/CheckMark';
import { MENU_ITEM } from '@/app/components/buttonStyles';
import { type Dispatch, type SetStateAction } from 'react';
import { Bell, Check, Star } from 'lucide-react';
import { type TaskTag } from '../types';

/**
 * A column's filter choices. Shown in its own dropdown or as a section of the
 * overflow menu, depending on how much room the column has.
 */
export default function FilterOptions({
  starredList,
  starredOnly,
  setStarredOnly,
  remindersOnly,
  setRemindersOnly,
  tags,
  filterTagIds,
  setFilterTagIds,
  activeFilters,
}: {
  starredList: boolean;
  starredOnly: boolean;
  setStarredOnly: Dispatch<SetStateAction<boolean>>;
  remindersOnly: boolean;
  setRemindersOnly: (on: boolean) => void;
  /** Only the tags in use on this list. */
  tags: TaskTag[];
  filterTagIds: number[];
  setFilterTagIds: Dispatch<SetStateAction<number[]>>;
  activeFilters: number;
}) {
  return (
    <>
      {!starredList && (
        <button
          onClick={() => setStarredOnly((v) => !v)}
          className={MENU_ITEM}
        >
          <CheckMark on={starredOnly} />
          <Star className="h-3.5 w-3.5 text-warning" fill="currentColor" />
          Starred
        </button>
      )}

      {/* The rail's toggle, for mobile where there is no rail. */}
      <button
        onClick={() => setRemindersOnly(!remindersOnly)}
        className={`${MENU_ITEM} md:hidden`}
      >
        <CheckMark on={remindersOnly} />
        <Bell className="h-3.5 w-3.5 text-muted-foreground" />
        Active reminders only
      </button>

      {tags.map((t) => {
        const on = filterTagIds.includes(t.id);
        return (
          <button
            key={t.id}
            onClick={() =>
              setFilterTagIds((prev) => (on ? prev.filter((x) => x !== t.id) : [...prev, t.id]))
            }
            className={MENU_ITEM}
          >
            <CheckMark on={on} />
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: t.color }}
            />
            <span className="truncate">{t.name}</span>
          </button>
        );
      })}

      {activeFilters > 0 && (
        <button
          onClick={() => {
            setFilterTagIds([]);
            setStarredOnly(false);
          }}
          className={`${MENU_ITEM} text-muted-foreground`}
        >
          Clear filters
        </button>
      )}
    </>
  );
}
