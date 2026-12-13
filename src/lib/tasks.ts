// Shared task helpers: the nesting limit, the flat-list -> tree assembly, and
// sorting. Deliberately free of DB imports so client components can use it too.

/**
 * How deep tasks are allowed to nest. 0 = top level, so 1 permits a single
 * level of subtasks (the Google Tasks shape).
 *
 * The database has no opinion about this — `tasks.parentId` is an ordinary
 * self-reference and the queries that walk it are recursive. Raising this
 * number is the whole change on the backend; the front end additionally needs
 * its indent affordance to offer the extra depth.
 */
export const MAX_TASK_DEPTH = 1;

/**
 * How many boards can sit side by side in the desktop view. Past three the
 * columns get too narrow for a task title to survive on one line at common
 * window widths.
 */
export const MAX_VISIBLE_BOARDS = 3;

/**
 * Which lists were last shown side by side, mirrored into a cookie so the
 * /tasks redirect can restore them on the server. A cookie rather than
 * localStorage because the decision is made before the client runs.
 */
export const VISIBLE_BOARDS_COOKIE = 'taskBoards';

/** The rail's "Reminders only" toggle, read on the server so it holds from first paint. */
export const REMINDERS_ONLY_COOKIE = 'taskRemindersOnly';

export type SortMode = 'manual' | 'alpha' | 'created' | 'remind' | 'deadline';

export const ACTIVE_SORT_MODES: SortMode[] = [
  'manual',
  'alpha',
  'created',
  'deadline',
  'remind',
];

export const SORT_LABELS: Record<SortMode, string> = {
  manual: 'My order',
  alpha: 'Alphabetical',
  created: 'Date created',
  remind: 'Reminder',
  deadline: 'Deadline',
};

/** 0 none, 1 low, 2 medium, 3 high: higher sorts first. */
export type Priority = 0 | 1 | 2 | 3;

export const PRIORITY_LABELS: Record<Priority, string> = {
  0: 'None',
  1: 'Low',
  2: 'Medium',
  3: 'High',
};

/**
 * Details the composer can carry alongside a title, so a task with a deadline
 * and tags takes one step rather than three. Everything is optional — the
 * composer is a title box first.
 */
export interface NewTaskDetails {
  /** "YYYY-MM-DD" as the viewer typed it. */
  dueDate?: string | null;
  /** "HH:MM", or absent for a deadline that names only a day. */
  dueTime?: string | null;
  /** Due as soon as possible; ignored when a date is given. */
  asap?: boolean;
  tagIds?: number[];
  /** Reminder, in the same shape setTaskScheduleAction takes. Needs a dueDate. */
  remindOffsetMinutes?: number | null;
  remindOffsetDays?: number | null;
  remindTimeOfDay?: string | null;
  priority?: Priority;
  /** A repeat read out of the title; needs a dueDate. */
  rrule?: string | null;
  /**
   * Shown in the Discord home channel's pinned list. Left out, the web app
   * uses the person's Settings default and every other caller makes it private.
   */
  isPublic?: boolean;
}

/**
 * Lists that aren't lists: a view over every board rather than a row in
 * task_boards. "All tasks" answers "what do I owe in total", "Starred" shows
 * what you singled out, wherever it lives.
 */
export const VIRTUAL_LISTS = ['all', 'starred'] as const;
export type VirtualList = (typeof VIRTUAL_LISTS)[number];

export const VIRTUAL_LIST_NAMES: Record<VirtualList, string> = {
  all: 'All tasks',
  starred: 'Starred',
};

export function isVirtualList(value: string): value is VirtualList {
  return (VIRTUAL_LISTS as readonly string[]).includes(value);
}

/**
 * Where a virtual list keeps its sort mode.
 *
 * `sortMode` is a column on task_boards and these have no row there, so it
 * goes in a cookie instead — one per list, the same trick the visible-board
 * set uses: written by the client, read on the server so the first paint is
 * already sorted. A cookie is also the more honest home for it. A board's sort
 * is a property of that board; how you like to read a cross-board view is a
 * property of the viewer.
 */
export const VIRTUAL_SORT_COOKIE_PREFIX = 'taskSort_';

/**
 * Manual order is scoped to (board, parent) — two tasks on different boards
 * have no order relative to each other — so a virtual list can't offer it,
 * and can't be dragged into one either.
 */
export const VIRTUAL_SORT_MODES: SortMode[] = ACTIVE_SORT_MODES.filter((m) => m !== 'manual');

export const DEFAULT_VIRTUAL_SORT: SortMode = 'deadline';

export interface TaskRow {
  id: number;
  boardId: number;
  parentId: number | null;
  depth: number;
  orderIndex: number;
  title: string;
  description: string | null;
  dueDatetime: string | null;
  dueHasTime: number;
  dueAsap: number;
  remindAt: string | null;
  remindOffsetMinutes: number | null;
  remindOffsetDays: number | null;
  remindTimeOfDay: string | null;
  isStarred: number;
  completedAt: string | null;
  rrule: string | null;
  counterValue: number | null;
  counterEnd: number | null;
  priority: number;
  /** 1 shows it in the Discord home channel's pinned list. */
  isPublic: number;
  createdAt: string | null;
}

export interface TaskNode extends TaskRow {
  children: TaskNode[];
}

/**
 * Assemble a flat row list into a forest.
 *
 * The server deliberately sends a flat list rather than pre-nested
 * `parent.subtasks` objects: a flat list plus this function is depth-agnostic,
 * so raising MAX_TASK_DEPTH doesn't ripple through every consumer.
 *
 * Rows whose parent is missing from the list (filtered out, or on another
 * board) are promoted to the top level rather than dropped, so a task can
 * never become invisible.
 */
export function buildTaskTree(rows: TaskRow[]): TaskNode[] {
  const nodes = new Map<number, TaskNode>();
  for (const row of rows) nodes.set(row.id, { ...row, children: [] });

  const roots: TaskNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id)!;
    const parent = row.parentId != null ? nodes.get(row.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

function compare(a: TaskNode, b: TaskNode, mode: SortMode): number {
  switch (mode) {
    case 'alpha':
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    case 'created':
      // Newest first, matching where the composer puts new tasks.
      return (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id - a.id;
    case 'deadline':
    case 'remind': {
      // ASAP outranks any date, and counts as a reminder that's already gone off.
      if (a.dueAsap !== b.dueAsap) return b.dueAsap - a.dueAsap;
      // Undated tasks sink to the bottom rather than sorting as "earliest".
      const key = mode === 'deadline' ? 'dueDatetime' : 'remindAt';
      const av = a[key];
      const bv = b[key];
      if (av && bv) return av.localeCompare(bv);
      if (av) return -1;
      if (bv) return 1;
      return a.orderIndex - b.orderIndex;
    }
    case 'manual':
    default:
      return a.orderIndex - b.orderIndex;
  }
}

/** Sort a forest in place, at every level. */
export function sortTaskTree(nodes: TaskNode[], mode: SortMode): TaskNode[] {
  nodes.sort((a, b) => compare(a, b, mode));
  for (const node of nodes) sortTaskTree(node.children, mode);
  return nodes;
}

/**
 * Whether a mode orders every task against every other one, subtasks included.
 *
 * Manual order is the only per-parent order: it is the sibling order you
 * dragged, and has nothing to say about where a subtask sits among tasks that
 * aren't its siblings. Every other mode reads a property of the task itself,
 * so a subtask due today belongs beside everything else due today rather than
 * buried under a parent due next month.
 */
export function isFlatSort(mode: SortMode): boolean {
  return mode !== 'manual';
}

/**
 * What a row is drawn as: the task, plus the subtasks still nested under it.
 */
export interface TaskRenderRow {
  node: TaskNode;
  children: TaskRenderRow[];
}

/**
 * How a mode decides a subtask belongs with its parent. `null` never groups —
 * a title or a creation time says nothing about being part of the same job.
 */
function groupKey(node: TaskNode, mode: SortMode): string | null {
  switch (mode) {
    // Same day, whatever the time: due 9am and due 5pm on Friday is one job.
    case 'deadline':
      if (node.dueAsap) return 'asap';
      return node.dueDatetime?.slice(0, 10) ?? 'undated';
    case 'remind':
      if (node.dueAsap) return 'asap';
      return node.remindAt?.slice(0, 10) ?? 'unset';
    default:
      return null;
  }
}

/**
 * Turn a forest into rows, detaching any subtask whose key differs from its
 * parent's so it can be sorted on its own.
 *
 * Nodes keep their `children` throughout, so callers that reason about a
 * subtree (completion cascades, dragging a task with its family) still can —
 * only where a row is drawn changes.
 */
function detachRows(
  roots: TaskNode[],
  key: (node: TaskNode) => string | null,
  order: (a: TaskNode, b: TaskNode) => number
): TaskRenderRow[] {
  const all = flattenTaskTree(roots);
  const byId = new Map(all.map((n) => [n.id, n]));

  const stays = (node: TaskNode): boolean => {
    const parent = node.parentId != null ? byId.get(node.parentId) : undefined;
    if (!parent) return false;
    const k = key(node);
    return k != null && k === key(parent);
  };

  const rowFor = (node: TaskNode): TaskRenderRow => ({
    node,
    children: node.children.filter(stays).sort(order).map(rowFor),
  });

  return all.filter((n) => !stays(n)).sort(order).map(rowFor);
}

/**
 * Every task in sort order, parents and subtasks competing on equal terms —
 * except a subtask that shares its parent's key, which stays nested, since
 * splitting up a family that's all due the same day only loses information.
 */
export function sortTasksFlat(nodes: TaskNode[], mode: SortMode): TaskRenderRow[] {
  return detachRows(
    nodes,
    (n) => groupKey(n, mode),
    (a, b) => compare(a, b, mode)
  );
}

/**
 * The completed pile: a log, newest first, grouped by the day things were
 * finished — which keeps a parent and the subtasks it closed with it together.
 */
export function completedRenderRows(nodes: TaskNode[]): TaskRenderRow[] {
  return detachRows(
    nodes,
    (n) => n.completedAt?.slice(0, 10) ?? 'unknown',
    (a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')
  );
}

/** The whole tree as rows, nothing detached. */
export function nestedRenderRows(nodes: TaskNode[]): TaskRenderRow[] {
  return nodes.map((node) => ({ node, children: nestedRenderRows(node.children) }));
}

/** Depth-first flatten, for rendering a tree as rows. */
export function flattenTaskTree(nodes: TaskNode[]): TaskNode[] {
  const out: TaskNode[] = [];
  const walk = (list: TaskNode[]) => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/** True when the node has at least one incomplete descendant. */
export function hasOpenDescendants(node: TaskNode): boolean {
  return node.children.some((c) => !c.completedAt || hasOpenDescendants(c));
}

export function countOpenDescendants(node: TaskNode): number {
  return node.children.reduce(
    (n, c) => n + (c.completedAt ? 0 : 1) + countOpenDescendants(c),
    0
  );
}
