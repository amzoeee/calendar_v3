import type { SettingsTag } from './types';

export type DropSpot = { id: number; pos: 'before' | 'after' | 'inside' } | { id: 'end' };

/**
 * The active list after dropping `dragId` at `drop`, as the arrange action
 * takes it. `rows` is the list in display order; `isNested` says whether a row
 * shows under a parent. A parent moves with its subtags.
 */
export function layoutAfterDrop(
  rows: SettingsTag[],
  isNested: (t: SettingsTag) => boolean,
  dragId: number,
  drop: DropSpot,
): { id: number; parentId: number | null }[] {
  const dragged = rows.find((t) => t.id === dragId)!;
  const group = isNested(dragged)
    ? [dragged]
    : [dragged, ...rows.filter((t) => isNested(t) && t.parentId === dragId)];
  const rest = rows.filter((t) => !group.includes(t));
  // Index just past a top-level row's subtags.
  const groupEnd = (rootId: number) => {
    let i = rest.findIndex((t) => t.id === rootId) + 1;
    while (i < rest.length && isNested(rest[i]) && rest[i].parentId === rootId) i++;
    return i;
  };

  let at = rest.length;
  let parentId: number | null = null;
  if (drop.id !== 'end') {
    const target = rest.find((t) => t.id === drop.id)!;
    const nested = isNested(target);
    if (drop.pos === 'inside') {
      parentId = target.id;
      at = groupEnd(target.id);
    } else if (drop.pos === 'before') {
      parentId = nested ? target.parentId : null;
      at = rest.indexOf(target);
    } else {
      parentId = nested ? target.parentId : null;
      at = nested ? rest.indexOf(target) + 1 : groupEnd(target.id);
    }
  }

  rest.splice(at, 0, ...group);
  return rest.map((t) => ({ id: t.id, parentId: t.id === dragId ? parentId : t.parentId }));
}
