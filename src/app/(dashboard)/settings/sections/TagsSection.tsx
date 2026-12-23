'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, ArchiveRestore, ChevronRight, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { useConfirm } from '@/app/components/ConfirmDialog';
import { useUndo } from '@/app/components/UndoToast';
import {
  archiveTagAction,
  arrangeTagsAction,
  deleteTagAction,
  restoreTagAction,
  unarchiveTagAction,
} from '@/features/tags/server/actions';
import { TAG_SCOPE_BADGES, tagTreeOrder } from '@/lib/tags';
import { BUTTON, ErrorText, Section } from '../controls';
import { layoutAfterDrop, type DropSpot } from '../tagLayout';
import type { SettingsTag } from '../types';
import TagDialog from './TagDialog';

function IconButton({ label, Icon, onClick }: { label: string; Icon: typeof Pencil; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="h-8.5 w-8.5 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition cursor-pointer"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

const Dot = ({ color }: { color: string }) => (
  <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: color }} />
);

export default function TagsSection({ initialTags }: { initialTags: SettingsTag[] }) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const { raiseUndo } = useUndo();
  // Local so a drop shows before the server confirms it.
  const [tagsList, setTagsList] = useState(initialTags);
  const [prevInitial, setPrevInitial] = useState(initialTags);
  if (prevInitial !== initialTags) {
    setPrevInitial(initialTags);
    setTagsList(initialTags);
  }
  const [dialog, setDialog] = useState<SettingsTag | 'new' | null>(null);

  const activeTags = tagTreeOrder(tagsList.filter((t) => !t.isArchived));
  const archivedTags = tagsList.filter((t) => t.isArchived === 1);
  const activeIds = new Set(activeTags.map((t) => t.id));
  // A subtag of an archived tag shows as top-level until its parent is back.
  const isNested = (t: SettingsTag) => t.parentId != null && activeIds.has(t.parentId);
  const hasSubtags = (id: number) => tagsList.some((t) => t.parentId === id);
  const activeGroups = activeTags
    .filter((t) => !isNested(t))
    .map((root) => ({ root, children: activeTags.filter((t) => isNested(t) && t.parentId === root.id) }));

  // Drag to reorder, or onto the middle of a top-level tag to nest under it.
  const [dragId, setDragId] = useState<number | null>(null);
  const [drop, setDrop] = useState<DropSpot | null>(null);
  const [arrangeError, setArrangeError] = useState('');
  const dragged = activeTags.find((t) => t.id === dragId);

  const hasVisibleSubtags = (id: number) => activeTags.some((t) => isNested(t) && t.parentId === id);
  const dropKey = (d: DropSpot | null) => (d ? ('pos' in d ? `${d.id}:${d.pos}` : 'end') : '');

  const handleDragOver = (e: React.DragEvent, target: SettingsTag) => {
    if (!dragged) return;
    if (target.id === dragged.id || (isNested(target) && target.parentId === dragged.id)) {
      setDrop(null);
      return;
    }
    e.preventDefault();
    const canNest = !hasSubtags(dragged.id);
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    let next: DropSpot;
    if (isNested(target)) {
      // A parent can't land among another tag's subtags, so it goes after that group.
      next = canNest
        ? { id: target.id, pos: y < 0.5 ? 'before' : 'after' }
        : { id: target.parentId!, pos: 'after' };
    } else if (y < 0.25) {
      next = { id: target.id, pos: 'before' };
    } else if (canNest && (y < 0.75 || hasVisibleSubtags(target.id))) {
      next = { id: target.id, pos: 'inside' };
    } else {
      next = { id: target.id, pos: y < 0.5 ? 'before' : 'after' };
    }
    if (dropKey(next) !== dropKey(drop)) setDrop(next);
  };

  const handleDragEnd = () => {
    setDragId(null);
    setDrop(null);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    if (dragId === null || !drop) return handleDragEnd();
    const layout = layoutAfterDrop(activeTags, isNested, dragId, drop);
    handleDragEnd();

    const previous = tagsList;
    const position = new Map(layout.map((t, i) => [t.id, { orderIndex: i + 1, parentId: t.parentId }]));
    setTagsList(tagsList.map((t) => ({ ...t, ...position.get(t.id) })));
    setArrangeError('');
    const res = await arrangeTagsAction(layout);
    if (res.error) {
      setTagsList(previous);
      setArrangeError(res.error);
    } else {
      router.refresh();
    }
  };

  const handleArchive = async (tagId: number, name: string) => {
    const ok = await confirm({
      title: `Archive tag “${name}”?`,
      message: 'You won’t be able to assign it to new events, but it will still show on the calendar.',
      confirmLabel: 'Archive',
    });
    if (ok) {
      await archiveTagAction(tagId);
      router.refresh();
      raiseUndo({
        message: `Archived “${name}”`,
        undo: async () => {
          await unarchiveTagAction(tagId);
          router.refresh();
        },
      });
    }
  };

  const handleUnarchive = async (tagId: number) => {
    await unarchiveTagAction(tagId);
    router.refresh();
  };

  const handleDeleteTag = async (tagId: number, name: string) => {
    // Query our api route handler to check if tag is in use
    let count = 0;
    try {
      const res = await fetch(`/api/events?tag=${encodeURIComponent(name)}`);
      const data = await res.json();
      count = data.events ? data.events.length : 0;
    } catch {
      // Still offer the delete, just without the count.
    }

    const subtags = tagsList.filter((t) => t.parentId === tagId).length;
    const message = [
      count > 0 && `It’s used by ${count} event${count === 1 ? '' : 's'}, which will become untagged.`,
      subtags > 0 && `Its ${subtags === 1 ? 'subtag' : `${subtags} subtags`} will become top-level.`,
    ].filter(Boolean).join(' ');
    const ok = await confirm({
      title: `Delete tag “${name}”?`,
      message: message || undefined,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (ok) {
      const snapshot = await deleteTagAction(tagId);
      router.refresh();
      raiseUndo({
        message: `Deleted “${name}”`,
        undo: async () => {
          const res = await restoreTagAction(snapshot);
          router.refresh();
          if (res.error) raiseUndo({ message: res.error, undo: null });
        },
      });
    }
  };

  const renderRow = (tag: SettingsTag) => {
    const nested = isNested(tag);
    const spot = drop && 'pos' in drop && drop.id === tag.id ? drop.pos : null;
    const isDragged = dragged && (tag.id === dragged.id || (nested && tag.parentId === dragged.id));
    return (
      <div
        key={tag.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', tag.name);
          setDragId(tag.id);
        }}
        onDragOver={(e) => handleDragOver(e, tag)}
        onDrop={handleDrop}
        onDragEnd={handleDragEnd}
        className={`relative flex items-center gap-3 h-11.5 border-b border-border cursor-grab active:cursor-grabbing select-none transition ${
          nested ? 'pl-8.5' : 'pl-1'
        } ${spot === 'inside' ? 'bg-primary/15' : ''} ${isDragged ? 'opacity-50' : ''}`}
      >
        {spot === 'before' && <div className="absolute inset-x-0 -top-px h-0.5 bg-primary pointer-events-none" />}
        {/* A top-level tag's 'after' line is drawn under its whole group. */}
        {spot === 'after' && nested && (
          <div className="absolute inset-x-0 -bottom-px h-0.5 bg-primary pointer-events-none" />
        )}
        <GripVertical className="h-4 w-4 text-muted-foreground shrink-0" />
        <Dot color={tag.color} />
        <span className="text-sm lg:text-[15px] truncate">{tag.name}</span>
        {tag.scope !== 'both' && (
          <span className="shrink-0 text-[13px] text-muted-foreground first-letter:uppercase">
            {TAG_SCOPE_BADGES[tag.scope as keyof typeof TAG_SCOPE_BADGES]}
          </span>
        )}
        <div className="ml-auto shrink-0 flex">
          <IconButton label={`Edit ${tag.name}`} Icon={Pencil} onClick={() => setDialog(tag)} />
          <IconButton label={`Archive ${tag.name}`} Icon={Archive} onClick={() => handleArchive(tag.id, tag.name)} />
          <IconButton label={`Delete ${tag.name}`} Icon={Trash2} onClick={() => handleDeleteTag(tag.id, tag.name)} />
        </div>
      </div>
    );
  };

  return (
    <Section
      id="tags"
      title="Tags"
      action={
        <button type="button" onClick={() => setDialog('new')} className={BUTTON}>
          Add tag
        </button>
      }
    >
      <div className="border-t border-border">
        {activeGroups.map(({ root, children }) => (
          <div key={root.id} className="relative">
            {renderRow(root)}
            {children.map(renderRow)}
            {drop && 'pos' in drop && drop.id === root.id && drop.pos === 'after' && (
              <div className="absolute inset-x-0 -bottom-px h-0.5 bg-primary pointer-events-none" />
            )}
          </div>
        ))}
        {dragged && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (drop?.id !== 'end') setDrop({ id: 'end' });
            }}
            onDrop={handleDrop}
            className={`h-11.5 flex items-center justify-center text-[13px] transition ${
              drop?.id === 'end' ? 'text-primary bg-primary/15' : 'text-muted-foreground'
            }`}
          >
            Move to the end
          </div>
        )}
      </div>
      <ErrorText>{arrangeError}</ErrorText>

      {archivedTags.length > 0 && (
        <details className="group">
          <summary className="h-11.5 flex items-center gap-2 text-sm lg:text-[15px] text-muted-foreground hover:text-foreground cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
            Archived tags
          </summary>
          <div className="border-t border-border">
            {archivedTags.map((tag) => (
              <div key={tag.id} className="flex items-center gap-3 h-11.5 pl-8.5 border-b border-border">
                <Dot color={tag.color} />
                <span className="text-sm lg:text-[15px] text-muted-foreground truncate">{tag.name}</span>
                <div className="ml-auto shrink-0 flex">
                  <IconButton label={`Unarchive ${tag.name}`} Icon={ArchiveRestore} onClick={() => handleUnarchive(tag.id)} />
                  <IconButton label={`Delete ${tag.name}`} Icon={Trash2} onClick={() => handleDeleteTag(tag.id, tag.name)} />
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {dialog && (
        <TagDialog tag={dialog === 'new' ? null : dialog} tags={tagsList} onClose={() => setDialog(null)} />
      )}
    </Section>
  );
}
