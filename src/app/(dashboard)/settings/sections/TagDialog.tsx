'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Overlay from '@/app/components/Overlay';
import Select from '@/app/components/Select';
import { addTagAction, updateTagAction } from '@/features/tags/server/actions';
import { suggestTagColor, TAG_SCOPE_LABELS, TAG_SCOPES, tagTreeOrder, type TagScope } from '@/lib/tags';
import { BUTTON, ErrorText, FIELD, Field, SELECT } from '../controls';
import type { SettingsTag } from '../types';

/** Adds a tag, or edits `tag` when given one. */
export default function TagDialog({ tag, tags, onClose }: { tag: SettingsTag | null; tags: SettingsTag[]; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState(() => tag?.color ?? suggestTagColor(tags.map((t) => t.color)));
  const [scope, setScope] = useState<TagScope>((tag?.scope as TagScope) ?? 'both');
  const [parentId, setParentId] = useState(tag?.parentId ?? null);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const title = tag ? 'Edit tag' : 'Add tag';
  const hasSubtags = tag !== null && tags.some((t) => t.parentId === tag.id);
  const parents = tagTreeOrder(tags).filter(
    (t) => t.id !== tag?.id && t.parentId == null && (!t.isArchived || t.id === tag?.parentId),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsSaving(true);
    try {
      if (tag) await updateTagAction(tag.id, name, color, scope, parentId);
      else await addTagAction(name, color, scope, parentId);
      router.refresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save the tag.');
      setIsSaving(false);
    }
  };

  return (
    <Overlay
      variant="responsive"
      onClose={onClose}
      aria-label={title}
      className="md:max-w-sm p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:pb-5"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <div className="flex gap-3">
          <Field label="Name" htmlFor="tag-name">
            <input
              id="tag-name"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={FIELD}
            />
          </Field>
          <div className="w-16">
            <Field label="Color" htmlFor="tag-color">
              <input
                id="tag-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className={`${FIELD} px-1.5 py-1 cursor-pointer`}
              />
            </Field>
          </div>
        </div>
        <Field label="Use for" htmlFor="tag-scope">
          <Select
            id="tag-scope"
            value={scope}
            onChange={setScope}
            className={SELECT}
            options={TAG_SCOPES.map((s) => ({ value: s, label: TAG_SCOPE_LABELS[s] }))}
          />
        </Field>
        <Field label="Subtag of" htmlFor="tag-parent">
          <Select<number>
            id="tag-parent"
            value={parentId ?? 0}
            onChange={(v) => setParentId(v || null)}
            disabled={hasSubtags}
            className={SELECT}
            options={[
              { value: 0, label: 'None' },
              ...parents.map((t) => ({ value: t.id, label: t.isArchived ? `${t.name} (archived)` : t.name })),
            ]}
          />
        </Field>
        {/* Says why the field above is disabled. */}
        {hasSubtags && <p className="text-[13px] text-muted-foreground">This tag has subtags of its own.</p>}
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={BUTTON}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="h-9.5 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:brightness-110 transition cursor-pointer disabled:opacity-50"
          >
            {tag ? 'Save' : 'Add tag'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
