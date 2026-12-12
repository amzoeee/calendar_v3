// The numbers Discord's /tdc and /tdr refer to tasks by.
//
// Every open top-level task has one, and keeps it until it's completed,
// removed or nested under another task. A task that needs one takes the
// smallest number free for its user, oldest task first, so "3" stays the
// same task while it's on the list.

export interface NumberedTask {
  id: number;
  number: number | null;
  /** Open and top level: the tasks that should have a number. */
  listed: boolean;
}

/**
 * The changes that make `tasks` (one user's, oldest first) follow the rule
 * above: id -> new number, or null to take one away.
 */
export function planTaskNumbers(tasks: NumberedTask[]): Map<number, number | null> {
  const changes = new Map<number, number | null>();
  const taken = new Set<number>();

  for (const task of tasks) {
    if (task.number == null) continue;
    if (!task.listed || taken.has(task.number)) changes.set(task.id, null);
    else taken.add(task.number);
  }

  let next = 1;
  for (const task of tasks) {
    if (!task.listed || (task.number != null && !changes.has(task.id))) continue;
    while (taken.has(next)) next += 1;
    changes.set(task.id, next);
    taken.add(next);
  }

  return changes;
}
